import { WsOrchestrationV2ContinueThreadRpc, WsRpcGroup } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { RpcClient } from "effect/rpc";

// The custom Mac host serves context review, while this checkout ships the mobile client.
export const makeWsRpcProtocolClient = RpcClient.make(
  WsRpcGroup.add(WsOrchestrationV2ContinueThreadRpc),
);
type RpcClientFactory = typeof makeWsRpcProtocolClient;
export type WsRpcProtocolClient =
  RpcClientFactory extends Effect.Effect<infer Client, any, any> ? Client : never;

// A server busy for a few seconds stops answering pings. Allow 15 seconds
// without any frame before dropping the socket.
export const PING_TIMEOUT = "15 seconds";
