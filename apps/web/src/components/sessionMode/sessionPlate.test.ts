import { expect, it } from "vite-plus/test";
import { readSessionPlate, plateLaneId } from "./sessionPlate";
import { pickLaneArtifact } from "./sessionMode.logic";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts";
const table =
  "| # | Item | Kind | Ready |\n| --- | --- | --- | --- |\n" +
  ["Acme Snacks", "Birch Tea", "Cobalt Coffee", "Dune Skincare", "Ember Candles", "Fjord Pet"]
    .map((name, i) => `| ${i + 1} | ${name} | Reply | Ready |`)
    .join("\n");
it("keeps the six published tasks after General posts a transit comparison", () => {
  const message = (text: string) =>
    ({ item: { type: "assistant_message", text } }) as OrchestrationV2ProjectedTurnItem;
  const published = message(table),
    transit = message("| Route | Transit |\n| - | - |\n| UPS | 2 days |");
  expect(pickLaneArtifact([published, transit], "plate")).toBe(published.item);
  const explicit = message("<!-- t3:plate -->\n" + table);
  expect(
    pickLaneArtifact([explicit, message(table.replace("Birch Tea", "Other row"))], "plate"),
  ).toBe(explicit.item);
  expect(readSessionPlate(table)?.rows.map((row) => row.title)).toHaveLength(6);
  expect(readSessionPlate(table)?.rows[1]?.title).toBe("Birch Tea");
  expect(readSessionPlate("```md\n" + table + "\n```")).toBeNull();
});
it("reopens a task by coordinator and identity through renumbering and updates", () => {
  const before = readSessionPlate(table)!.rows[1]!;
  const after = readSessionPlate(table.replace("2 | Birch Tea", "9 | Birch Tea"))!.rows[1]!;
  expect(plateLaneId("atlas", before.identity)).toBe(plateLaneId("atlas", after.identity));
  expect(plateLaneId("personal", before.identity)).not.toBe(plateLaneId("atlas", after.identity));
});
