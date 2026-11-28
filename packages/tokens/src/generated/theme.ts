// Generated from packages/tokens/tokens.json by scripts/generate.mjs. Do not edit.
export const tokens = {
  "color": {
    "light": {
      "surface": "#F3F4F0",
      "card": "#FFFFFF",
      "sunken": "#EDEEE8",
      "ink": "#1C1917",
      "muted": "#6E615A",
      "border": "#D5D7CD",
      "accent": "#EB9D29",
      "accentEdge": "#8E5A03",
      "wall": "#D9D3CC",
      "wallEdge": "#BFB5A9",
      "onAccent": "#1A1000",
      "record": "#DC2626",
      "recordEdge": "#7F1D1D",
      "onRecord": "#FFFFFF",
      "brand": "#9D6537",
      "danger": "#DC2626",
      "ok": "#16A34A",
      "info": "#1D4ED8",
      "infoSoft": "#DBEAFE",
      "share": "#6D28D9",
      "shareSoft": "#EDE9FE",
      "save": "#C2410C",
      "saveSoft": "#FFEDD5",
      "tagSage": "#DCE5D3",
      "tagSky": "#D5E3EC",
      "tagLavender": "#E1DBEC",
      "tagPeach": "#F3DCCD",
      "tagSand": "#EBE1CC",
      "tagForest": "#2F6B3A",
      "tagOcean": "#1F5E8C",
      "tagViolet": "#5B4699",
      "tagRust": "#A8452A",
      "tagGold": "#8A6410",
      "onTagStrong": "#FFFFFF",
      "scrim": "rgba(0, 0, 0, 0.45)",
      "scrimStrong": "rgba(0, 0, 0, 0.55)"
    },
    "dark": {
      "surface": "#1C1917",
      "card": "#28231F",
      "sunken": "#352F2A",
      "ink": "#ECE9E4",
      "muted": "#AB9E91",
      "border": "#3A3530",
      "accent": "#EB9D29",
      "accentEdge": "#8E5A03",
      "wall": "#4D4440",
      "wallEdge": "#6E615A",
      "onAccent": "#1A1000",
      "record": "#DC2626",
      "recordEdge": "#7F1D1D",
      "onRecord": "#FFFFFF",
      "brand": "#E29452",
      "danger": "#EF4444",
      "ok": "#22C55E",
      "info": "#8AB4F8",
      "infoSoft": "#1E3250",
      "share": "#C4B5FD",
      "shareSoft": "#2E2550",
      "save": "#FDBA74",
      "saveSoft": "#3D2A1A",
      "tagSage": "#3B4636",
      "tagSky": "#33424D",
      "tagLavender": "#403A4F",
      "tagPeach": "#523C31",
      "tagSand": "#4A4233",
      "tagForest": "#2F6B3A",
      "tagOcean": "#1F5E8C",
      "tagViolet": "#5B4699",
      "tagRust": "#A8452A",
      "tagGold": "#8A6410",
      "onTagStrong": "#FFFFFF",
      "scrim": "rgba(0, 0, 0, 0.45)",
      "scrimStrong": "rgba(0, 0, 0, 0.55)"
    }
  },
  "radius": {
    "control": 4,
    "block": 6,
    "card": 8,
    "pill": 999
  },
  "spacing": {
    "1": 4,
    "2": 8,
    "3": 12,
    "4": 16,
    "5": 20,
    "6": 24,
    "8": 32,
    "10": 40
  },
  "fontSize": {
    "caption": 12,
    "body": 15,
    "title": 20,
    "display": 28
  },
  "size": {
    "hardWall": 3,
    "hardWallPressed": 1
  },
  "contrastPairs": [
    [
      "ink",
      "surface"
    ],
    [
      "ink",
      "card"
    ],
    [
      "ink",
      "sunken"
    ],
    [
      "muted",
      "surface"
    ],
    [
      "muted",
      "card"
    ],
    [
      "muted",
      "sunken"
    ],
    [
      "onAccent",
      "accent"
    ],
    [
      "ink",
      "tagSage"
    ],
    [
      "ink",
      "tagSky"
    ],
    [
      "ink",
      "tagLavender"
    ],
    [
      "ink",
      "tagPeach"
    ],
    [
      "ink",
      "tagSand"
    ],
    [
      "onTagStrong",
      "tagForest"
    ],
    [
      "onTagStrong",
      "tagOcean"
    ],
    [
      "onTagStrong",
      "tagViolet"
    ],
    [
      "onTagStrong",
      "tagRust"
    ],
    [
      "onTagStrong",
      "tagGold"
    ],
    [
      "onRecord",
      "record"
    ]
  ]
} as const;

export type ColorToken = keyof typeof tokens.color.light;
