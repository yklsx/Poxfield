import type { Metadata } from "next";
import { GuardedLink as Link, NavigationGuardProvider } from "@/modules/deck-management/components/NavigationGuard";
import "./globals.css";
import "./workbench.css";

export const metadata: Metadata = {
  title: "pox — MTG deck manager & AI power rating",
  description:
    "Commander deck management with AI-assisted power level analysis. Unofficial Fan Content.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body suppressHydrationWarning={true}>
        <NavigationGuardProvider>
        <header className="site-header">
          <Link href="/" className="brand" aria-label="pox home">
            <span className="brand-glyph">P</span>
            <span><strong>pox</strong><small>Commander field notes</small></span>
          </Link>
          <nav aria-label="Main navigation">
            <Link href="/">Decks</Link>
            <Link href="/cards">Card search</Link>
          </nav>
        </header>
        {children}
        <footer className="site-footer">
          <span>Unofficial Fan Content. Not approved or endorsed by Wizards of the Coast.</span>
          <span>Card data and images from <a href="https://scryfall.com">Scryfall</a>. Images are linked directly.</span>
        </footer>
        </NavigationGuardProvider>
      </body>
    </html>
  );
}
