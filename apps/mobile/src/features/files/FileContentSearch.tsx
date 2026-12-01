import type { AppBarMenu } from "../../components/ui/AppBar.types";
import { createEnvironmentRpcQueryAtomFamily } from "@t3tools/client-runtime/state/runtime";
import {
  PROJECT_SEARCH_CONTENTS_QUERY_MAX_LENGTH,
  WS_METHODS,
  type EnvironmentId,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { LegendList } from "@legendapp/list/react-native";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { AppText } from "../../components/ui/AppText";
import { ListRow } from "../../components/ui/ListRow";
import { useContentTopInset, useContentBottomInset } from "../../components/ui/useBarInset";
import { connectionAtomRuntime } from "../../connection/runtime";
import { useDebouncedValue } from "../../state/queries";
import { useEnvironmentQuery } from "../../state/query";

const contentSearch = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "mobile:projects:search-contents",
  tag: WS_METHODS.projectsSearchContents,
  staleTimeMs: 5000,
  idleTtlMs: 60000,
});

export function useFileSearchMenu(
  contents: boolean,
  setContents: (value: boolean) => void,
): AppBarMenu {
  const gt = useGT();
  return {
    title: gt("Search in"),
    icon: "line.3.horizontal.decrease",
    items: [
      {
        id: "names",
        title: gt("File names"),
        selected: !contents,
        onPress: () => setContents(false),
      },
      {
        id: "contents",
        title: gt("Contents"),
        selected: contents,
        onPress: () => setContents(true),
      },
    ],
  };
}

export function FileContentSearch(props: {
  environmentId: EnvironmentId;
  cwd: string;
  query: string;
  onSelectFile: (path: string, line: number) => void;
}) {
  const gt = useGT();
  const sent = useDebouncedValue(props.query, 250);
  const valid =
    props.query.length > 0 && props.query.length <= PROJECT_SEARCH_CONTENTS_QUERY_MAX_LENGTH;
  const current = valid && sent === props.query;
  const query = useEnvironmentQuery(
    current
      ? contentSearch({
          environmentId: props.environmentId,
          input: {
            cwd: props.cwd,
            query: sent,
            limit: 100,
            caseSensitive: false,
            wholeWord: false,
            useRegex: false,
          },
        })
      : null,
  );
  const top = useContentTopInset();
  const bottom = useContentBottomInset();
  return (
    <LegendList
      renderScrollComponent={NativeScrollView}
      extraData={props.onSelectFile}
      contentContainerStyle={{ paddingTop: top, paddingBottom: bottom }}
      onRefresh={current ? query.refresh : undefined}
      refreshing={current && !!query.data && query.isPending}
      keyboardShouldPersistTaps="handled"
      data={current ? (query.data?.matches ?? []) : []}
      keyExtractor={(item) => JSON.stringify([item.path, item.lineNumber])}
      renderItem={({ item }) => (
        <ListRow
          label={item.path + ":" + item.lineNumber}
          description={item.lineContent.trim()}
          onPress={() => props.onSelectFile(item.path, item.lineNumber)}
        />
      )}
      ListEmptyComponent={
        <AppText className="p-4 text-foreground-muted">
          {props.query.length === 0
            ? gt("Search file contents")
            : !valid
              ? gt("Search text is too long")
              : !current || query.isPending
                ? gt("Searching…")
                : (query.error ?? gt("No matches"))}
        </AppText>
      }
      ListFooterComponent={
        current && query.data?.truncated ? (
          <AppText className="p-4">{gt("Showing the first 100 matches")}</AppText>
        ) : undefined
      }
    />
  );
}
