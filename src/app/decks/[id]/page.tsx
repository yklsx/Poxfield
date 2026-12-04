import DeckEditor from "@/modules/deck-management/components/DeckWorkbench";

export default async function DeckPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <DeckEditor key={id} deckId={id} />;
}
