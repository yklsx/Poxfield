import CardSearch from "@/modules/data-foundation/components/CardSearch";
import { getDb } from "@/lib/cards";

export default function CardsPage() {
  const dbReady = getDb() !== null;
  return (
    <main className="page-shell narrow-page">
      <div className="section-heading">
        <div>
          <p className="eyebrow">CARD INDEX</p>
          <h1>Card search</h1>
        </div>
      </div>
      {dbReady ? <CardSearch /> : <div className="notice notice-warning">The card database has not been initialized.</div>}
    </main>
  );
}
