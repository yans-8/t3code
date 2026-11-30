import { EnvironmentId, type PlaybookMutation } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  command: vi.fn(),
  connected: vi.fn(),
  updateSettings: {},
}));

vi.mock("@t3tools/client-runtime/state/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@t3tools/client-runtime/state/runtime")>()),
  runAtomCommand: mocks.command,
}));
vi.mock("gt-react-native", () => ({ msg: (message: string) => message }));
vi.mock("../../../i18n/messages", () => ({ m: (message: string) => message }));
vi.mock("../../../state/atom-registry", () => ({ appAtomRegistry: {} }));
vi.mock("../../../state/server", () => ({
  serverEnvironment: { updateSettings: mocks.updateSettings },
}));
vi.mock("../personalSettings", () => ({ readConnectedServerConfigs: mocks.connected }));

import { writePlaybookMutation } from "./savePlaybook";

it("reports only the hosts that need retry or an update", async () => {
  const connected = { environmentId: EnvironmentId.make("connected"), label: "Connected Mac" };
  const older = { environmentId: EnvironmentId.make("older"), label: "Older Mac" };
  const offline = { environmentId: EnvironmentId.make("offline"), label: "Offline Mac" };
  const mutation = {
    kind: "save",
    create: true,
    id: "same-id-on-retry",
    name: "Review",
    message: "Review this",
    project: null,
    send: false,
  } satisfies PlaybookMutation;
  const host = (target: typeof connected, playbookSettingsMutation: boolean) => ({
    ...target,
    config: { environment: { capabilities: { playbookSettingsMutation } } },
  });
  mocks.connected.mockReturnValue([host(connected, true), host(older, false)]);
  mocks.command.mockResolvedValueOnce(AsyncResult.success({ playbooks: [{ id: mutation.id }] }));

  const failures = await writePlaybookMutation([connected, older, offline], mutation);
  expect(failures.map(({ target }) => target)).toEqual([older, offline]);
  expect(mocks.command).toHaveBeenCalledTimes(1);
  expect(mocks.command.mock.calls[0]?.[2]).toEqual({
    environmentId: connected.environmentId,
    input: { patch: { playbookMutation: mutation } },
  });

  mocks.connected.mockReturnValue([host(connected, true), host(older, true), host(offline, true)]);
  mocks.command.mockResolvedValue(AsyncResult.success({ playbooks: [{ id: mutation.id }] }));
  expect(
    await writePlaybookMutation(
      failures.map(({ target }) => target),
      mutation,
    ),
  ).toEqual([]);
  expect(mocks.command.mock.calls.slice(1).map((call) => call[2].environmentId)).toEqual([
    older.environmentId,
    offline.environmentId,
  ]);
});
