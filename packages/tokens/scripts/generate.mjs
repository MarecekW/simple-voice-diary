// Generates every platform's design tokens from tokens.json.
// Outputs are committed; `npm run tokens:check` fails when they are stale.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const tokens = JSON.parse(readFileSync(join(root, "tokens.json"), "utf8"));
const HEADER = "Generated from packages/tokens/tokens.json by scripts/generate.mjs. Do not edit.";

const kebab = (s) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(" ");
const colors = Object.entries(tokens.color);
// A colour with an `alpha` is see-through: the alpha is part of its theme value and its class,
// and its CSS variable holds only the rgb, like every other.
const plain = (c, mode) =>
  c.alpha === undefined ? c[mode] : `rgba(${rgb(c[mode]).replaceAll(" ", ", ")}, ${c.alpha})`;

function write(path, content) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

// 1. TypeScript: plain values, for code that needs a number or a hex string.
const themeOf = (mode) => Object.fromEntries(colors.map(([name, c]) => [name, plain(c, mode)]));
write(
  join(root, "src/generated/theme.ts"),
  `// ${HEADER}
export const tokens = ${JSON.stringify(
    {
      color: { light: themeOf("light"), dark: themeOf("dark") },
      radius: tokens.radius,
      spacing: tokens.spacing,
      fontSize: tokens.fontSize,
      size: tokens.size,
      contrastPairs: tokens.contrastPairs,
    },
    null,
    2,
  )} as const;

export type ColorToken = keyof typeof tokens.color.light;
`,
);

// 2. CSS variables: one set for light, one for dark. Components use one class per token
//    (bg-surface, text-ink) and never a dark: variant.
const vars = (mode) =>
  colors.map(([name, c]) => `    --color-${kebab(name)}: ${rgb(c[mode])};`).join("\n");
write(
  join(root, "src/generated/tokens.css"),
  `/* ${HEADER} */
@layer base {
  :root {
${vars("light")}
  }
  .dark:root {
${vars("dark")}
  }
}
`,
);

// 3. Tailwind preset (NativeWind v4): colors resolve to the CSS variables above.
const px = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [kebab(k), `${v}px`]));
const preset = {
  theme: {
    extend: {
      colors: Object.fromEntries(
        colors.map(([name, c]) => [
          kebab(name),
          `rgb(var(--color-${kebab(name)}) / ${c.alpha ?? "<alpha-value>"})`,
        ]),
      ),
      borderRadius: px(tokens.radius),
      spacing: px(tokens.spacing),
      fontSize: px(tokens.fontSize),
    },
  },
};
write(
  join(root, "src/generated/tailwind-preset.cjs"),
  `// ${HEADER}
module.exports = ${JSON.stringify(preset, null, 2)};
`,
);

console.log("tokens generated");
