import { z } from "zod";

export const importedDeckBoardSchema = z.enum([
  "commander",
  "mainboard",
  "sideboard",
  "maybeboard",
  "companion",
]);

export type ImportedDeckBoard = z.infer<typeof importedDeckBoardSchema>;

export type ImportedDeckEntry = {
  name: string;
  quantity: number;
  board: ImportedDeckBoard;
  setCode: string | null;
  collectorNumber: string | null;
  foil: boolean;
  categories: string[];
};

export type ImportedDeckZoneEntry = Omit<ImportedDeckEntry, "board">;

export type MoxfieldImportResult = {
  name: string;
  source: {
    kind: "moxfield";
    deckId: string;
    endpointVersion: "v2" | "v3";
  };
  entries: ImportedDeckEntry[];
  commanders: ImportedDeckZoneEntry[];
  mainboard: ImportedDeckZoneEntry[];
  sideboard: ImportedDeckZoneEntry[];
  maybeboard: ImportedDeckZoneEntry[];
  companions: ImportedDeckZoneEntry[];
};

const moxfieldCardSchema = z.object({
  name: z.string().trim().min(1),
  set: z.string().trim().min(1).nullish(),
  cn: z.string().trim().min(1).nullish(),
  collectorNumber: z.string().trim().min(1).nullish(),
});

export const moxfieldEntrySchema = z.object({
  quantity: z.number().int().positive().max(999),
  boardType: z.string().trim().min(1).optional(),
  card: moxfieldCardSchema,
  finish: z.string().trim().min(1).optional(),
  foil: z.boolean().optional(),
  categories: z.array(z.string().trim().min(1)).optional(),
  tags: z.array(z.string().trim().min(1)).optional(),
});

const boardSchema = z.record(z.string(), moxfieldEntrySchema);

const v2Shape = z.object({
  name: z.string().trim().min(1),
  commander: boardSchema.optional(),
  commanders: boardSchema.optional(),
  mainboard: boardSchema.optional(),
  sideboard: boardSchema.optional(),
  maybeboard: boardSchema.optional(),
  companion: boardSchema.optional(),
  companions: boardSchema.optional(),
});

export const moxfieldV2DeckSchema = v2Shape.superRefine((deck, context) => {
  if (deck.commander && deck.commanders) {
    context.addIssue({
      code: "custom",
      message: "payload cannot contain both commander and commanders boards",
    });
  }
  if (deck.companion && deck.companions) {
    context.addIssue({
      code: "custom",
      message: "payload cannot contain both companion and companions boards",
    });
  }
  const entryCount = [
    deck.commander,
    deck.commanders,
    deck.mainboard,
    deck.sideboard,
    deck.maybeboard,
    deck.companion,
    deck.companions,
  ].reduce((total, board) => total + Object.keys(board ?? {}).length, 0);
  if (entryCount === 0) {
    context.addIssue({ code: "custom", message: "deck must contain at least one card" });
  }
});

export const moxfieldV3DeckSchema = z
  .object({
    name: z.string().trim().min(1),
    boards: z.object({
      commander: boardSchema.optional(),
      commanders: boardSchema.optional(),
      mainboard: boardSchema.optional(),
      sideboard: boardSchema.optional(),
      maybeboard: boardSchema.optional(),
      companion: boardSchema.optional(),
      companions: boardSchema.optional(),
    }),
  })
  .superRefine((deck, context) => {
    const boards = deck.boards;
    if (boards.commander && boards.commanders) {
      context.addIssue({
        code: "custom",
        message: "payload cannot contain both commander and commanders boards",
      });
    }
    if (boards.companion && boards.companions) {
      context.addIssue({
        code: "custom",
        message: "payload cannot contain both companion and companions boards",
      });
    }
    const entryCount = Object.values(boards).reduce(
      (total, board) => total + Object.keys(board ?? {}).length,
      0,
    );
    if (entryCount === 0) {
      context.addIssue({ code: "custom", message: "deck must contain at least one card" });
    }
  });

export type ParsedMoxfieldEntry = z.infer<typeof moxfieldEntrySchema>;
export type ParsedMoxfieldV2Deck = z.infer<typeof moxfieldV2DeckSchema>;
export type ParsedMoxfieldV3Deck = z.infer<typeof moxfieldV3DeckSchema>;
