import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./app/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        brand: { DEFAULT: "#22322A", dark: "#1A2620" }, // Vhagar Nomad Green
        accent: "#5E1A20", // Wild Garnet
        // Store POS / store ERP (storepos, storeims). Vhagar brand on a calm,
        // warm-neutral enterprise canvas. Contrast checked: muted on panel 5.6:1.
        store: {
          canvas: "#F4F2EC", // page — warm near-white (brand paper, lightened)
          panel: "#FFFFFF",
          sunken: "#EFEBE3", // inputs, table heads, wells
          line: "#E4DED2", // hairlines and borders
          ink: "#1C1A16", // body text (brand ink)
          muted: "#6E685D", // secondary text
          nomad: "#22322A", // Nomad Green — chrome, primary actions
          "nomad-2": "#2E4238", // hover / raised chrome
          dune: "#CBC2B0", // Dune Mist — text and marks on Nomad
          clay: "#8C7358", // Taupe Soil — quiet accent
          garnet: "#5E1A20", // Wild Garnet — destructive, alerts
          ok: "#2F6B4F", // success
        },
      },
    },
  },
  plugins: [],
};
export default config;
