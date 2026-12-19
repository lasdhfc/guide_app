"""Generate Android's published place catalog from the team's source CSV."""
import csv
import json
from pathlib import Path
import sys

categories = {'architecture': 'Архитектура', 'history': 'История', 'museums': 'Музеи',
              'parks': 'Парки и природа', 'monuments': 'Памятники', 'unusual': 'Необычные места',
              'culture': 'Театры и культура'}
with Path(sys.argv[1]).open(encoding='utf-8-sig', newline='') as source:
    places = []
    for row in csv.DictReader(source):
        if row['is_published'] != 'true':
            continue
        slug = row['category_slug']
        places.append(dict(id=row['id'], name=row['name'], summary=row['summary'],
                           address=row['address'] or None, imageKey=row['image_key'] or None,
                           latitude=float(row['latitude']), longitude=float(row['longitude']),
                           category=dict(slug=slug, name=categories[slug]),
                           avgVisitDurationSeconds=int(row['avg_visit_duration_s']) if row['avg_visit_duration_s'] else None,
                           minGpsDwellSeconds=int(row['min_gps_dwell_s']) if row['min_gps_dwell_s'] else None,
                           opensAt=row['opens_at'] or None, closesAt=row['closes_at'] or None,
                           isOpen24h=row['is_open_24h']=='true',
                           openWeekdays=[int(x) for x in row['open_weekdays'].strip('{}').split(',') if x],
                           openingHoursNote=row['opening_hours_note'] or None,
                           requiresBooking=row['requires_booking']=='true', coordinatesApproximate=row['coordinates_approximate']=='true'))
Path(sys.argv[2]).write_text(json.dumps(sorted(places, key=lambda x: x['name']), ensure_ascii=False, indent=2), encoding='utf-8')
