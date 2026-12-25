export function Skyline() {
  return (
    <svg className="sky" viewBox="0 0 400 320" preserveAspectRatio="none" aria-hidden="true">
      <circle cx="278" cy="127" r="95" fill="none" stroke="#fff9df" opacity=".23" strokeWidth="33" />
      <circle cx="278" cy="127" r="73" fill="#fff5c3" />
      <g stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round">
        <path d="M66 103q6 -3 11 4q4 -7 11 -7m-2 -15q4 -1 8 4q2 -5 7 -5M306 86q5 -2 9 4q3 -6 9 -5" />
      </g>
      <path
        fill="#d58a60"
        d="M0 197v-45h30v14h12v-27l9 -12 9 12v28h22v-11h19v31h104v-17h39v-20h19v15h26v-31h9v-13l6 -12 6 12v13h9v36h20v-24h42v21h20v36Z"
      />
      <path
        fill="#518577"
        d="M0 178q22 -51 44 0q25 -39 48 3q26 -20 56 10l118 -5q17 -49 39 -5q15 -28 30 -9q31 -55 65 -9v64H0Z"
      />
      <path fill="#7cc4ad" d="M0 204h400v116H0z" />
      <path fill="#ffdf92" d="M242 204h72l-28 6 43 4 -61 7 28 5 -51 9 19 -12 -32 -4 33 -9Z" />
      <path fill="#398678" d="M0 218q124 12 193 30T400 232v88H0Z" />
      <g stroke="#d3f0d7" opacity=".7" strokeWidth="2" strokeLinecap="round">
        <path d="M90 222h37m15 6h25m134 12h25m-67 13h31M43 248h50m18 13h33m172 12h52" />
      </g>
      <g className="bridge" stroke="#244d46" fill="none">
        {Array.from({ length: 8 }, (_, i) => (
          <path
            key={i}
            strokeWidth="1.5"
            d={`M${20 + i * 15} 193L154 ${61 + i * 12}L${358 - i * 25} 193`}
          />
        ))}
        <path strokeWidth="7" d="M136 215L154 55 172 215M0 194H400M65 194v17m260 -17v17" />
        <path stroke="#fff8da" strokeWidth="3" d="M0 189H400" />
      </g>
      <path
        fill="#194e43"
        d="M0 190q29 1 36 42q24 -12 42 21q31 -9 63 22Q208 315 326 269q21 -31 36 -24q12 -47 38 -39v114H0Z"
      />
      <path
        stroke="#ffce88"
        strokeDasharray="4 8"
        strokeLinecap="round"
        strokeWidth="3"
        fill="none"
        d="M-5 268Q63 266 125 288T293 287Q363 256 361 215"
      />
      <path
        fill="#c45239"
        stroke="#fff3cd"
        strokeWidth="3"
        d="M361 217q-19 -19 -19 -31a19 19 0 1 1 38 0q0 12 -19 31Z"
      />
      <circle cx="361" cy="186" r="7" fill="#fff4dd" />
    </svg>
  );
}

export type IconName =
  | "arrow"
  | "building"
  | "check"
  | "chevron"
  | "clock"
  | "close"
  | "compass"
  | "history"
  | "leaf"
  | "location"
  | "map"
  | "museum"
  | "pin"
  | "route"
  | "spark"
  | "trash";

const iconPaths: Record<IconName, React.ReactNode> = {
  arrow: (
    <>
      <path d="m5 12 7-7 7 7" />
      <path d="M12 19V5" />
    </>
  ),
  building: (
    <>
      <path d="M3 21h18M5 21V8l7-4 7 4v13" />
      <path d="M9 21v-6h6v6M9 10h.01M15 10h.01" />
    </>
  ),
  check: <path d="m5 12 4 4L19 6" />,
  chevron: <path d="m15 18-6-6 6-6" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  close: <path d="m7 7 10 10M17 7 7 17" />,
  compass: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="m15.5 8.5-2 5-5 2 2-5 5-2Z" />
    </>
  ),
  history: (
    <>
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5M12 7v5l3 2" />
    </>
  ),
  leaf: (
    <>
      <path d="M20 4c-8 0-14 4-14 10 0 3 2 5 5 5 6 0 9-7 9-15Z" />
      <path d="M4 21c2-5 6-8 12-11" />
    </>
  ),
  location: (
    <path
      fill="currentColor"
      stroke="none"
      fillRule="evenodd"
      d="M12 1.5a8.5 8.5 0 0 0-8.5 8.5c0 3.3 2.2 6.1 7.65 12.35a1.12 1.12 0 0 0 1.7 0C18.3 16.1 20.5 13.3 20.5 10A8.5 8.5 0 0 0 12 1.5ZM12 6.1a3.7 3.7 0 1 0 0 7.4 3.7 3.7 0 1 0 0-7.4Z"
    />
  ),
  map: (
    <>
      <path d="m3 6 5-2 8 3 5-2v14l-5 2-8-3-5 2V6Z" />
      <path d="M8 4v14M16 7v14" />
    </>
  ),
  museum: (
    <>
      <path d="m3 10 9-6 9 6M5 10h14M6 10v7M10 10v7M14 10v7M18 10v7M3 20h18" />
    </>
  ),
  pin: (
    <>
      <path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z" />
      <circle cx="12" cy="10" r="2.5" />
    </>
  ),
  route: (
    <>
      <circle cx="6" cy="18" r="2" />
      <circle cx="18" cy="6" r="2" />
      <path d="M8 18h3a3 3 0 0 0 3-3v-6a3 3 0 0 1 3-3" />
    </>
  ),
  spark: (
    <>
      <path d="m12 3 1.4 4.1L17 9l-3.6 1.9L12 15l-1.4-4.1L7 9l3.6-1.9L12 3Z" />
      <path d="m5 15 .8 2.2L8 18l-2.2.8L5 21l-.8-2.2L2 18l2.2-.8L5 15Z" />
    </>
  ),
  trash: (
    <>
      <path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6" />
    </>
  ),
};

export function Icon({
  name,
  size = 20,
  strokeWidth = 1.8,
}: {
  name: IconName;
  size?: number;
  strokeWidth?: number;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {iconPaths[name]}
    </svg>
  );
}

export function AppHeader({
  title,
  onBack,
  transparent = false,
}: {
  title: string;
  onBack?: () => void;
  transparent?: boolean;
}) {
  return (
    <div className={`app-header ${transparent ? "header-transparent" : ""}`}>
      {onBack ? (
        <button className="icon-button" onClick={onBack} aria-label="Назад">
          <Icon name="chevron" />
        </button>
      ) : (
        <span className="header-spacer" />
      )}
      <strong>{title}</strong>
      <span className="header-spacer" />
    </div>
  );
}

export function formatDistance(meters: number) {
  return meters < 1000
    ? `${Math.round(meters)} м`
    : `${(meters / 1000).toFixed(1).replace(".", ",")} км`;
}

export function formatDuration(seconds: number) {
  const minutes = Math.max(1, Math.round(seconds / 60));
  return minutes < 60 ? `${minutes} мин` : `${Math.floor(minutes / 60)} ч ${minutes % 60} мин`;
}

export function placeWord(count: number) {
  if (count % 10 === 1 && count % 100 !== 11) return "место";
  if ([2, 3, 4].includes(count % 10) && ![12, 13, 14].includes(count % 100)) return "места";
  return "мест";
}
