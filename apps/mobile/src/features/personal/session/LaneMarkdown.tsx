import { tryOpenWebLink } from "../../../lib/openExternalUrl";
import { SelectableMarkdownText } from "../../../native/SelectableMarkdownText";
import { useMarkdownPreviewStyles } from "../../files/FileMarkdownPreview";

/** A message's markdown in a lane, with web links opening outside the app. */
export function LaneMarkdown(props: { readonly markdown: string }) {
  const styles = useMarkdownPreviewStyles();
  return (
    <SelectableMarkdownText
      markdown={props.markdown}
      textStyle={styles.nativeTextStyle}
      onLinkPress={(href) => {
        void tryOpenWebLink(href);
      }}
    />
  );
}
