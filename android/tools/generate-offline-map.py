"""Build the Tyumen basemap bundled with the Android APK from an OSM GeoPackage.

Requires Python 3 and Tippecanoe >= 2.17 (PMTiles output).
"""
import argparse
import collections
import json
from pathlib import Path
import sqlite3
import struct
import subprocess
import tempfile

# Covers the city's supplied map and all of the guide's places.
BOUNDS = (65.34, 57.04, 65.79, 57.26)
ROAD_ZOOM = {
    'motorway': 10, 'trunk': 10, 'primary': 11, 'secondary': 12, 'tertiary': 12,
    'residential': 13, 'unclassified': 13, 'living_street': 14, 'road': 14,
    'service': 15, 'pedestrian': 14, 'footway': 15, 'cycleway': 15,
    'path': 15, 'track': 14, 'steps': 16, 'bridleway': 15,
}
VEGETATION = {'wood', 'forest', 'scrub', 'grassland', 'grass', 'heath', 'shrubbery', 'park', 'garden', 'recreation_ground', 'allotments', 'flowerbed'}
LAND = {'residential', 'industrial', 'commercial', 'retail', 'education', 'cemetery', 'farmland', 'garages', 'railway', 'construction', 'brownfield', 'religious'}
SPORT = {'pitch', 'playground', 'stadium', 'sports_centre', 'track', 'dog_park'}


def intersects(box):
    return box[0] <= BOUNDS[2] and box[1] <= BOUNDS[3] and box[2] >= BOUNDS[0] and box[3] >= BOUNDS[1]


def read_geometry(blob):
    """Decode the standard 2D WKB geometry stored after the GeoPackage header."""
    if blob is None or blob[:2] != b'GP':
        return None
    flags = blob[3]
    if flags & 16:  # Empty geometry.
        return None
    envelope_type = (flags >> 1) & 7
    envelope_size = {0: 0, 1: 32, 2: 48, 3: 48, 4: 64}[envelope_type]
    if envelope_size:
        min_x, max_x, min_y, max_y = struct.unpack_from(('<' if flags & 1 else '>') + '4d', blob, 8)
        if not intersects((min_x, min_y, max_x, max_y)):
            return None
    def parse(offset):
        endian = '<' if blob[offset] == 1 else '>'
        kind = struct.unpack_from(endian + 'I', blob, offset + 1)[0]
        offset += 5
        def number():
            nonlocal offset
            n = struct.unpack_from(endian + 'I', blob, offset)[0]
            offset += 4
            return n
        def points(n):
            nonlocal offset
            result = list(struct.iter_unpack(endian + '2d', memoryview(blob)[offset:offset + 16 * n]))
            offset += 16 * n
            return result
        if kind == 1:
            coordinates = points(1)[0]
        elif kind == 2:
            coordinates = points(number())
        elif kind == 3:
            coordinates = [points(number()) for _ in range(number())]
        elif kind in (4, 5, 6):
            coordinates = []
            for _ in range(number()):
                child, offset = parse(offset)
                coordinates.append(child['coordinates'])
        else:
            raise ValueError(f'Unsupported WKB geometry type {kind}')
        return {'type': {1: 'Point', 2: 'LineString', 3: 'Polygon', 4: 'MultiPoint', 5: 'MultiLineString', 6: 'MultiPolygon'}[kind], 'coordinates': coordinates}, offset
    geometry, end = parse(8 + envelope_size)
    if end != len(blob):
        raise ValueError('Invalid GeoPackage WKB size')
    if geometry['type'] == 'Point' and not intersects((*geometry['coordinates'], *geometry['coordinates'])):
        return None
    return geometry


def export_map(gpkg, output):
    counts = collections.Counter()
    with sqlite3.connect(gpkg.resolve().as_uri() + '?mode=ro&immutable=1', uri=True) as db, output.open('w', encoding='utf-8') as out:
        db.row_factory = sqlite3.Row
        spatial_ref = {row[0] for row in db.execute('SELECT srs_id FROM gpkg_geometry_columns')}
        if spatial_ref != {4326}:
            raise ValueError('The source must use WGS84 (EPSG:4326).')

        def emit(row, layer, kind, minzoom, **extra):
            geometry = read_geometry(row['geom'])
            if geometry is None:
                return
            properties = {'kind': kind, **extra}
            if row['name']:
                properties['name'] = row['name']
            feature = {'type': 'Feature', 'geometry': geometry, 'properties': properties,
                       'tippecanoe': {'layer': layer, 'minzoom': minzoom}}
            out.write(json.dumps(feature, ensure_ascii=False, separators=(',', ':')) + '\n')
            counts[layer] += 1

        for row in db.execute('SELECT geom,name,building,landuse,natural,leisure,amenity,other_tags FROM multipolygons'):
            tags = row['other_tags'] or ''
            if row['natural'] == 'water' or row['landuse'] == 'reservoir' or '"waterway"=>"riverbank"' in tags:
                emit(row, 'water', 'water', 10)
            elif row['building'] and row['building'] != 'no':
                emit(row, 'buildings', 'building', 14)
            elif row['natural'] in VEGETATION or row['landuse'] in VEGETATION or row['leisure'] in VEGETATION:
                kind = 'wood' if row['natural'] == 'wood' or row['landuse'] == 'forest' else 'green'
                emit(row, 'land', kind, 11 if kind == 'wood' else 12)
            elif row['leisure'] in SPORT:
                emit(row, 'land', 'sport', 14)
            elif row['natural'] in ('wetland', 'sand', 'beach'):
                emit(row, 'land', row['natural'], 12)
            elif row['landuse'] in LAND:
                emit(row, 'land', row['landuse'], 12)
            elif row['amenity'] == 'parking':
                emit(row, 'land', 'parking', 15)

        for row in db.execute('SELECT geom,name,highway,waterway,railway,z_order,other_tags FROM lines'):
            highway = row['highway'] or ''
            base = highway.removesuffix('_link')
            if base in ROAD_ZOOM:
                tags = row['other_tags'] or ''
                emit(row, 'roads', base, ROAD_ZOOM[base],
                     order=row['z_order'] or 0,
                     bridge='"bridge"=>"yes"' in tags,
                     tunnel='"tunnel"=>"yes"' in tags)
            elif row['waterway'] in ('river', 'stream', 'canal', 'drain', 'ditch'):
                emit(row, 'waterways', row['waterway'], 11 if row['waterway'] == 'river' else 14)
            elif row['railway'] in ('rail', 'light_rail', 'tram'):
                emit(row, 'railway', row['railway'], 12)

        for row in db.execute("SELECT geom,name,place FROM points WHERE name IS NOT NULL AND place IN ('city','town','suburb','neighbourhood','village','hamlet')"):
            emit(row, 'labels', row['place'], 10 if row['place'] in ('city', 'town') else 12)
    print('Exported layers:', dict(counts), flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--tippecanoe', default='tippecanoe')
    args = parser.parse_args()
    if args.output.suffix != '.pmtiles':
        parser.error('Output must have the .pmtiles extension')
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='tyumen-map-') as working:
        features = Path(working) / 'city.geojsonl'
        export_map(args.source, features)
        subprocess.run([args.tippecanoe, '--output', str(args.output.resolve()), '--force',
                        '--minimum-zoom=10', '--maximum-zoom=17', '--read-parallel',
                        '--drop-densest-as-needed', '--quiet',
                        '--clip-bounding-box=' + ','.join(map(str, BOUNDS)),
                        '--name=Tyumen offline basemap', '--attribution=© OpenStreetMap contributors',
                        str(features)], check=True)
    print(f'{args.output.name}: {args.output.stat().st_size / 1024**2:.1f} MiB')


if __name__ == '__main__':
    main()
