import { type EnvironmentId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useRef, useState, type ComponentRef } from "react";
import {
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { AppText as Text } from "../../components/ui/AppText";
import { projectEnvironment } from "../../state/projects";
import { useAtomQueryRunner } from "../../state/use-atom-query-runner";
import { formatMarkdownSelection } from "./markdownFileEditing";
import { useAtomCommand } from "../../state/use-atom-command";

export function MarkdownFileEditor(props: {
  readonly contents: string;
  readonly cwd: string;
  readonly environmentId: EnvironmentId;
  readonly relativePath: string;
  readonly canWrite: boolean;
  readonly onClose: () => void;
  readonly onSaved: () => Promise<void>;
}) {
  const gt = useGT();
  const [original] = useState(props.contents);
  const [draft, setDraft] = useState(original);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const selection = useRef({ start: 0, end: 0 });
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const writeFile = useAtomCommand(projectEnvironment.writeFile);
  const readFile = useAtomQueryRunner(projectEnvironment.readFile, { refresh: true });
  const close = () => {
    if (saving) return;
    if (draft === original) props.onClose();
    else
      Alert.alert(gt("Discard changes?"), undefined, [
        { text: gt("Cancel"), style: "cancel" },
        { text: gt("Discard"), style: "destructive", onPress: props.onClose },
      ]);
  };
  const format = (prefix: string, suffix?: string) => {
    const formatted = formatMarkdownSelection(draft, selection.current, prefix, suffix);
    setDraft(formatted.contents);
    const next = formatted.cursor;
    selection.current = { start: next, end: next };
    inputRef.current?.focus();
    requestAnimationFrame(() => inputRef.current?.setSelection(next, next));
  };
  const persist = async () => {
    const target = {
      environmentId: props.environmentId,
      input: { cwd: props.cwd, relativePath: props.relativePath },
    };
    const before = await readFile(target);
    if (!AsyncResult.isSuccess(before)) return gt("Could not save file. Try again.");
    if (
      before.value.contents !== original ||
      before.value.truncated ||
      before.value.exists === false
    ) {
      return gt("The file changed on the host. Copy your changes before reopening it.");
    }
    const result = await writeFile({
      environmentId: props.environmentId,
      input: { cwd: props.cwd, relativePath: props.relativePath, contents: draft },
    });
    if (!AsyncResult.isSuccess(result)) return gt("Could not save file. Try again.");
    const after = await readFile(target);
    return !AsyncResult.isSuccess(after) || after.value.contents !== draft || after.value.truncated
      ? gt("Could not confirm the saved file. Copy your changes before closing.")
      : null;
  };
  const save = async () => {
    if (saving || draft === original || !props.canWrite) return;
    setSaving(true);
    setError(null);
    const failure = await persist().catch(() => gt("Could not save file. Try again."));
    setSaving(false);
    if (failure) setError(failure);
    else await props.onSaved();
  };
  return (
    <Modal presentationStyle="fullScreen" animationType="slide" onRequestClose={close}>
      <SafeAreaView className="flex-1 bg-sheet">
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          style={{ flex: 1 }}
        >
          <View className="flex-row items-center justify-between border-b border-border px-4">
            <Pressable
              accessibilityRole="button"
              onPress={close}
              disabled={saving}
              className="min-h-12 justify-center"
            >
              <Text className="text-foreground">{gt("Cancel")}</Text>
            </Pressable>
            <Text
              className="flex-1 px-3 text-center font-t3-medium text-foreground"
              numberOfLines={1}
            >
              {props.relativePath.split("/").at(-1)}
            </Text>
            <Pressable
              accessibilityRole="button"
              disabled={saving || draft === original || !props.canWrite}
              onPress={() => void save()}
              className="min-h-12 justify-center"
            >
              <Text
                className={
                  saving || draft === original || !props.canWrite
                    ? "text-foreground-muted"
                    : "font-t3-medium text-accent"
                }
              >
                {saving ? gt("Saving…") : gt("Save")}
              </Text>
            </Pressable>
          </View>
          <View className="border-b border-border">
            <ScrollView
              horizontal
              keyboardShouldPersistTaps="always"
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ paddingHorizontal: 8 }}
            >
              {[
                { label: gt("Bold"), mark: "B", prefix: "**", suffix: "**" },
                { label: gt("Italic"), mark: "I", prefix: "_", suffix: "_" },
                { label: gt("Heading"), mark: "H", prefix: "## " },
                { label: gt("List"), mark: "•", prefix: "- " },
                { label: gt("Checklist"), mark: "☐", prefix: "- [ ] " },
                { label: gt("Link"), mark: "↗", prefix: "[", suffix: "](https://)" },
                { label: gt("Code"), mark: "`", prefix: "`", suffix: "`" },
                { label: gt("Quote"), mark: "❯", prefix: "> " },
              ].map((item) => (
                <Pressable
                  key={item.mark}
                  accessibilityRole="button"
                  accessibilityLabel={item.label}
                  onPress={() => format(item.prefix, item.suffix)}
                  disabled={saving}
                  className="min-h-11 min-w-11 items-center justify-center"
                >
                  <Text className="font-t3-medium text-foreground">{item.mark}</Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>
          {error && (
            <Text accessibilityRole="alert" className="p-3 text-foreground">
              {error}
            </Text>
          )}
          <TextInput
            ref={inputRef}
            className="text-foreground"
            accessibilityLabel={gt("Markdown source")}
            multiline
            value={draft}
            onChangeText={setDraft}
            onSelectionChange={(event) => {
              selection.current = event.nativeEvent.selection;
            }}
            editable={!saving}
            autoCorrect={false}
            autoCapitalize="none"
            spellCheck={false}
            style={{
              flex: 1,
              padding: 16,
              fontSize: 15,
              lineHeight: 23,
              textAlignVertical: "top",
            }}
          />
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}
