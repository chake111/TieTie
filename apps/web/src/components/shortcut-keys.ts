export const modifierKey = /Mac|iPhone|iPad/.test(navigator.platform)
  ? "⌘"
  : "Ctrl";

export const toolShortcuts = [
  ["select", "选择", "V"],
  ["hand", "抓手", "H"],
  ["note", "便签", "N"],
  ["rect", "矩形", "R"],
  ["circle", "圆形", "O"],
  ["zone", "分区", "F"],
  ["arrow", "连线", "L"],
  ["pen", "画笔", "P"],
  ["comment", "批注", "C"],
] as const;
