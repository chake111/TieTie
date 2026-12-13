export const CANVAS_TOKENS = {
  background: "#F6FAFF",
  dotColor: "#CBDCE9",
  dotRadius: 1.25,
  dotSpacing: 24,
  accent: "#216ACB",
  accentHover: "#17559F",
  accentSoft: "#E2F1FF",
  action: "#FFDA58",
  actionHover: "#FFCE36",
  brandInk: "#193630",
  accentRing: "rgba(33, 106, 203, 0.18)",
  glassBackground: "rgba(255, 255, 255, 0.96)",
  glassBorder: "rgba(77, 122, 157, 0.20)",
  glassBlur: 12,
  textPrimary: "#192F40",
  textBody: "#21394C",
  textSecondary: "#405B72",
  textMuted: "#526B80",
  danger: "#F43F5E",
  fontSans:
    "'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Noto Sans CJK SC', system-ui, -apple-system, sans-serif",
} as const;

const cardBorder = "rgba(15, 23, 42, 0.08)";
export const CARD_TONES = {
  yellow: {
    className: "tone-card-yellow",
    fill: "#FFEA85",
    border: cardBorder,
    label: "柠檬黄",
  },
  pink: {
    className: "tone-card-pink",
    fill: "#FFC5D7",
    border: cardBorder,
    label: "樱花粉",
  },
  blue: {
    className: "tone-card-blue",
    fill: "#B9E3FF",
    border: cardBorder,
    label: "晴空蓝",
  },
  green: {
    className: "tone-card-green",
    fill: "#BFF2D8",
    border: cardBorder,
    label: "薄荷绿",
  },
  white: {
    className: "tone-card-white",
    fill: "#FFFFFF",
    border: "rgba(15, 23, 42, 0.14)",
    label: "纯白",
  },
} as const;
export const SHAPE_COLORS = [
  "yellow",
  "pink",
  "blue",
  "green",
  "white",
] as const;
export const STICKY_COLORS = ["yellow", "pink", "blue", "green"] as const;

export const ZONE_TONES = {
  slate: {
    className: "tone-zone-slate",
    fill: "#F8FAFC",
    border: "#CBD5E1",
    label: "浅岩灰",
  },
  amber: {
    className: "tone-zone-amber",
    fill: "#FFFBEB",
    border: "#FDE68A",
    label: "琥珀黄",
  },
  green: {
    className: "tone-zone-green",
    fill: "#F0FDF4",
    border: "#BBF7D0",
    label: "清新绿",
  },
  blue: {
    className: "tone-zone-blue",
    fill: "#EFF6FF",
    border: "#BFDBFE",
    label: "浅天蓝",
  },
  rose: {
    className: "tone-zone-rose",
    fill: "#FFF1F2",
    border: "#FECDD3",
    label: "柔和粉",
  },
} as const;

export const STROKE_TONES = {
  ink: { color: "#1E293B", markerId: "tietie-arrow-ink", label: "墨黑" },
  indigo: { color: "#5B5CE6", markerId: "tietie-arrow-indigo", label: "靛蓝" },
  orange: {
    color: "#F97316",
    markerId: "tietie-arrow-orange",
    label: "珊瑚橙",
  },
  emerald: {
    color: "#10B981",
    markerId: "tietie-arrow-emerald",
    label: "翡翠绿",
  },
} as const;

export const AVATAR_TONES = {
  indigo: { className: "tone-peer-indigo", color: "#5B5CE6" },
  pink: { className: "tone-peer-pink", color: "#EC4899" },
  orange: { className: "tone-peer-orange", color: "#F97316" },
  emerald: { className: "tone-peer-emerald", color: "#10B981" },
  sky: { className: "tone-peer-sky", color: "#0EA5E9" },
  violet: { className: "tone-peer-violet", color: "#8B5CF6" },
  rose: { className: "tone-peer-rose", color: "#F43F5E" },
  amber: { className: "tone-peer-amber", color: "#F59E0B" },
} as const;

export const NOTE_FONTS = {
  sans: "黑体",
  hand: "手写",
  serif: "宋体",
  round: "圆体",
  fang: "仿宋",
  clerical: "隶书",
} as const;
export type NoteFont = keyof typeof NOTE_FONTS;

export const FONT_SIZES = {
  sm: { className: "fs-sm", pixels: 13, lineHeight: 1.5 },
  md: { className: "fs-md", pixels: 16, lineHeight: 1.5 },
  lg: { className: "fs-lg", pixels: 19, lineHeight: 1.45, weight: 500 },
} as const;
export const ARROW_STYLES = ["solid", "dashed"] as const;
export const ELEMENT_TYPES = ["sticky", "rect", "circle"] as const;
export const REACTION_EMOJIS = ["🔥", "❤️", "👍", "💀", "😂"] as const;

export type StickyColor = (typeof STICKY_COLORS)[number];
export type ShapeColor = (typeof SHAPE_COLORS)[number];
export type ZoneColor = keyof typeof ZONE_TONES;
export type StrokeColor = keyof typeof STROKE_TONES;
export type AvatarColor = keyof typeof AVATAR_TONES;
export type FontSize = keyof typeof FONT_SIZES;
export type ArrowStyle = (typeof ARROW_STYLES)[number];
export type ElementType = (typeof ELEMENT_TYPES)[number];
export type ReactionEmoji = (typeof REACTION_EMOJIS)[number];

export const DEFAULT_TOKENS = {
  stickyColor: "yellow",
  shapeColor: "white",
  zoneColor: "slate",
  penColor: "ink",
  arrowColor: "indigo",
  avatarColor: "indigo",
  fontSize: "md",
  arrowStyle: "solid",
} as const;

export const WORLD_MIN = -50_000;
export const WORLD_MAX = 50_000;
export const VIEWPORT_ZOOM = {
  min: 0.25,
  max: 2.5,
  wheelIn: 1.09,
  wheelOut: 0.92,
  buttonStep: 0.15,
} as const;
export const FIT_ZOOM = {
  min: 0.25,
  max: 1,
  padding: { horizontal: 56, top: 84, bottom: 96 },
  emptyViewport: { x: 0, y: 0, zoom: 1 },
} as const;

export const OBJECT_SIZES = {
  zone: {
    default: [440, 680],
    min: [240, 180],
    max: [4000, 4000],
    radius: 24,
    hitArea: 12,
    borderWidth: 1.5,
  },
  sticky: {
    default: [185, 195],
    min: [140, 120],
    max: [800, 1200],
    radius: 14,
  },
  rect: { default: [164, 88], min: [80, 56], max: [800, 800], radius: 16 },
  circle: { default: [128, 128], min: [72, 72], max: [600, 600], radius: 9999 },
} as const;

export const COMMENT_SIZE = {
  expandedWidth: 248,
  pinSize: 34,
  radius: [16, 16, 16, 4],
} as const;
export const PEN = {
  width: 3.5,
  maxPoints: 1000,
  minSampleDistance: 2.5,
} as const;
export const ARROW = {
  width: 2.5,
  linecap: "round",
  dashArray: "7 5",
  maxBend: 68,
  bendRatio: 0.14,
  minOppositeOffset: 24,
  minDistance: 1,
  labelT: 0.5,
} as const;
export const REACTION_PILL = {
  fontSize: 11,
  height: 22,
  animationMs: 1300,
} as const;
export const DUPLICATE_OFFSET = { x: 24, y: 24 } as const;
export const Z_ORDER = {
  zones: 10,
  arrowPaths: 20,
  elements: 30,
  arrowheadsAndStrokes: 40,
  arrowLabels: 50,
  comments: 60,
  awareness: 70,
  selectionToolbar: 100,
  toolbars: 110,
  banner: 115,
  toast: 120,
} as const;

export const MAX_OBJECTS_SOFT_CAP = 500;
export const TEXT_LIMITS = {
  title: 100,
  zoneTitle: 100,
  arrowLabel: 100,
  nickname: 24,
  sticky: { soft: 2_000, hard: 8_000 },
  shape: { soft: 200, hard: 1_000 },
  comment: { soft: 2_000, hard: 8_000 },
} as const;
export const UNTITLED_BOARD = "未命名白板";
export const UNTITLED_ZONE = "未命名分区";
