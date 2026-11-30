import { createContext } from "react";

export interface SessionReadingPosition {
  readonly offset: number;
  readonly followingEnd: boolean;
  readonly expanded: boolean;
}

export const SessionReadingPositions = createContext<Map<string, SessionReadingPosition> | null>(
  null,
);
