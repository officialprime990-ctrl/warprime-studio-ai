import "./globals.css";

export const metadata = {
  title: "WarPrime Studio AI — One-click 60-second AI war movies",
  description: "Type an idea, press one button, get a 60-second acted movie with real generated video, camera moves and sound. Press Next to continue the story. By WarPrime Media & Films.",
  robots: { index: true, follow: true },
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
