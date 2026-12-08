import { Keyboard } from "react-native";
import { uuidv4 } from "../../lib/uuid";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { askT3DraftParams } from "./thread-route-state";

export function useAskT3() {
  const selectDetail = useSelectWorkspaceDetail();
  return () => {
    Keyboard.dismiss();
    selectDetail({ name: "Thread", params: askT3DraftParams(uuidv4()) });
  };
}
