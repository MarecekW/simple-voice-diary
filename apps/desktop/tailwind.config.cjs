/** @type {import('tailwindcss').Config} */
module.exports = {
  presets: [require("@repo/tokens/tailwind-preset")],
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
};
