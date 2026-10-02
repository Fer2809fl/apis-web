import "./globals.css";

export const metadata = {
  title: "Asta APIs",
  description: "Panel de APIs con registro, inicio de sesión y keys.",
  icons: { icon: "/favicon.svg" },
};

export default function RootLayout({ children }) {
  return (
    <html lang="es">
      <body>{children}</body>
    </html>
  );
}