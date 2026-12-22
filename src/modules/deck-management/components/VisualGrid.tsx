"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";

/** Row height exposes 40% of each card; the final row keeps the entire card visible. */
export default function VisualGrid({ cards }: { cards: ReactNode[] }) {
  const container = useRef<HTMLDivElement>(null);
  const [columns, setColumns] = useState(1);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) =>
      setColumns(Math.max(1, Math.floor((entry.contentRect.width + 2) / 144))),
    );
    observer.observe(container.current!);
    return () => observer.disconnect();
  }, []);
  const lastRow = Math.floor((cards.length - 1) / columns) * columns;
  return (
    <div
      ref={container}
      className="wb-group-entries wb-overlap-grid"
      style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
    >
      {cards.map((card, index) => (
        <div key={index} className={`wb-grid-cell ${index >= lastRow ? "wb-grid-last-row" : ""}`}>
          {card}
        </div>
      ))}
    </div>
  );
}
