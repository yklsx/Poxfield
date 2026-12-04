import DeckLibrary from "@/modules/deck-management/components/DeckImport";
import { getDb } from "@/lib/cards";

export default function Home() {
  const dbReady = getDb() !== null;
  return <DeckLibrary dbReady={dbReady} />;
}
