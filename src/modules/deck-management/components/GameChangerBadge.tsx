import {
  GAME_CHANGER_CHECKED_AT,
  GAME_CHANGER_POLICY_VERSION,
  GAME_CHANGER_SOURCE_URL,
} from "@/lib/game-changers";
export default function GameChangerBadge() {
  return (
    <a
      className="wb-game-changer"
      href={GAME_CHANGER_SOURCE_URL}
      target="_blank"
      rel="noreferrer"
      aria-label="Game Changer"
      title={`Official Game Changer · policy ${GAME_CHANGER_POLICY_VERSION} · checked ${GAME_CHANGER_CHECKED_AT}. Open the official list.`}
    >
      GC
    </a>
  );
}
