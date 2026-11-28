/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./src/**/*.{ts,tsx}"],
  // Light and dark are switched by the CSS variables in @repo/tokens, so components
  // use one class per token (bg-surface, text-ink) and no dark: variants.
  darkMode: "class",
  presets: [require("nativewind/preset"), require("@repo/tokens/tailwind-preset")],
  theme: {
    extend: {
      // Static font files have no weight axis in React Native: each weight is its own family.
      fontFamily: {
        sans: ["Inter_400Regular"],
        medium: ["Inter_500Medium"],
        semibold: ["Inter_600SemiBold"],
        bold: ["Inter_700Bold"],
        mono: ["GeistMono_400Regular"],
        "mono-medium": ["GeistMono_500Medium"],
      },
    },
  },
  plugins: [],
};
