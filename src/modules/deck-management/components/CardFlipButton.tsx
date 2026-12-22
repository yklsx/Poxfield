import { Icon } from "@/modules/data-foundation/components/ManaSymbols";

export default function CardFlipButton({
  name,
  faceIndex,
  onClick,
}: {
  name: string;
  faceIndex: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="wb-card-flip"
      aria-label={`Flip ${name}`}
      aria-pressed={faceIndex > 0}
      title={faceIndex > 0 ? "Show front face" : "Show reverse face"}
      onClick={onClick}
    >
      <Icon name="flip" />
    </button>
  );
}
