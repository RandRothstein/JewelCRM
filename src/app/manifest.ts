import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "JewelCRM",
    short_name: "JewelCRM",
    description: "Jewellery CRM and retail operations",
    start_url: "/dashboard",
    scope: "/",
    display: "standalone",
    background_color: "#f4f7f5",
    theme_color: "#0f4c3a",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
