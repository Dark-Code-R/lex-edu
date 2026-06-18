import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";
export default defineConfig({
    plugins: [react()],
    resolve: {
        alias: {
            "@": path.resolve(__dirname, "src"),
        },
    },
    server: {
        proxy: {
            // todo lo que empiece con /chat se reenvía a Flask
            "/chat": {
                target: "http://localhost:5000",
                changeOrigin: true,
                secure: false,
                // no necesitas rewrite porque la ruta es igual
            },
        },
    },
});
