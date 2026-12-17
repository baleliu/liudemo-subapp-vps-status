import { defineConfig } from "vite"

export default defineConfig({
  base: "./",
  build: {
    rolldownOptions: {
      input: {
        full: "index.html",
        preview: "preview.html",
      },
    },
  },
})
