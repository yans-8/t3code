import { LegendList } from "@legendapp/list/react-native";
import { Button } from "../../components/ui/Button";
import type {
  ProviderApprovalDecision,
  ProviderApprovalOption,
  RuntimeRequestId,
} from "@t3tools/contracts";
import {
  type ApprovalTextPart,
  approvalTextParts,
  approvalTextRangeParts,
  approvalTextRanges,
  FULL_ACCESS_OVERRIDE_QUESTION,
  fullAccessOverrideExplanation,
  PUSH_HOOKS_APPROVAL_QUESTION,
  pushHooksApprovalRows,
} from "@t3tools/client-runtime/state/thread-requests";
import { T, useGT, useMessages, plural, part as gtPart } from "gt-react-native";
import { type ComponentRef, useRef, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Sheet } from "../../components/ui/Sheet";
import type { PendingApproval } from "@t3tools/client-runtime/work-log/thread-feed";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";

const APPROVAL_PREVIEW_LIMIT = {
  length: 4_000,
  namedRuns: 200,
  tailLength: 1_000,
  tailNamedRuns: 50,
};

export interface PendingApprovalCardProps {
  readonly canOperateThread: boolean;
  readonly approval: PendingApproval;
  readonly respondingApprovalId: RuntimeRequestId | null;
  readonly onRespond: (
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
  ) => Promise<unknown>;
}

export function PendingApprovalCard(props: PendingApprovalCardProps) {
  const gt = useGT();
  const m = useMessages();
  const options: ReadonlyArray<ProviderApprovalOption> = props.approval.options ?? [
    { decision: "accept", label: gt`Allow once` },
    { decision: "acceptForSession", label: gt`Allow session` },
    {
      decision: "decline",
      label: gt({ context: "verb, rejects the approval request" })`Decline`,
    },
  ];
  const warning = options.find((option) => option.warning)?.warning;
  const canRespond = props.approval.responseCapability === "live";
  const disabled = !canRespond || props.respondingApprovalId === props.approval.requestId;
  const [explanationOpen, setExplanationOpen] = useState(false);
  const [review, setReview] = useState<{
    readonly requestId: RuntimeRequestId;
    readonly detail: string;
  } | null>(null);
  // T3 Code's own question reads as the app asking: a plain sentence, then what it names.
  const { pushHooks } = props.approval;
  const detailText = pushHooks ? undefined : props.approval.detail;
  const detail = detailText ? approvalTextParts(detailText, APPROVAL_PREVIEW_LIMIT) : null;
  const needsFullReview = (detail?.hiddenLength ?? 0) > 0;
  const reviewOpen =
    needsFullReview &&
    review?.requestId === props.approval.requestId &&
    review.detail === detailText;
  const renderOptions = (available: ReadonlyArray<ProviderApprovalOption>) => (
    <View className="gap-2">
      {available.map((option) => (
        <Button
          key={option.decision}
          label={option.label}
          tone={
            option.decision === "accept"
              ? "primary"
              : option.decision === "decline"
                ? "danger"
                : "secondary"
          }
          disabled={disabled || !props.canOperateThread}
          onPress={() => void props.onRespond(props.approval.requestId, option.decision)}
          fullWidth
        />
      ))}
    </View>
  );
  return (
    <View className="gap-2.5 rounded-[20px] border border-border bg-card-alt p-4">
      <Text className="font-t3-bold text-2xs uppercase tracking-[1.1px] text-foreground-secondary">
        <T>Approval needed</T>
      </Text>
      <Text className="font-t3-bold text-lg text-foreground">
        {pushHooks
          ? m(PUSH_HOOKS_APPROVAL_QUESTION)
          : (props.approval.appName ?? props.approval.requestKind)}
      </Text>
      {pushHooks ? (
        <View className="gap-1.5">
          {pushHooksApprovalRows(pushHooks, m).map((row, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- rows never reorder and two hooks may read alike
            <View key={index} className="gap-0.5">
              <Text className="font-sans text-xs text-foreground-muted">{row.label}</Text>
              <Text selectable className="font-sans text-sm leading-normal text-foreground">
                {row.name ? `${row.name}  ` : null}
                <Text className="font-mono text-sm text-foreground">{row.code}</Text>
              </Text>
            </View>
          ))}
        </View>
      ) : detail ? (
        <>
          {detail.hiddenLength > 0 ? (
            <>
              <ApprovalTextScroll parts={detail.parts} />
              <Text className="font-sans text-xs leading-normal text-warning-foreground">
                {gt`${plural(
                  { count: detail.hiddenLength },
                  {
                    one: gtPart`… ${{ hidden: detail.hiddenLength.toLocaleString() }} character in the middle is not shown.`,
                    other: gtPart`… ${{ hidden: detail.hiddenLength.toLocaleString() }} characters in the middle are not shown.`,
                  },
                )} The text ends with:`}
              </Text>
              <ApprovalTextScroll parts={detail.tail} fromEnd />
              <Button
                label={gt`Review full details`}
                tone="secondary"
                onPress={() => {
                  if (detailText !== undefined) {
                    setReview({ requestId: props.approval.requestId, detail: detailText });
                  }
                }}
                fullWidth
              />
            </>
          ) : (
            <ApprovalTextParts parts={detail.parts} />
          )}
        </>
      ) : null}
      {props.approval.reason ? (
        <Text className="font-sans text-xs leading-normal text-warning-foreground">
          {props.approval.reason}
        </Text>
      ) : null}
      {props.approval.fullAccessOverride ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: explanationOpen }}
          onPress={() => setExplanationOpen((open) => !open)}
        >
          <Text className="font-t3-bold text-xs text-foreground-secondary underline">
            {m(FULL_ACCESS_OVERRIDE_QUESTION)}
          </Text>
          {explanationOpen ? (
            <Text className="mt-1 font-sans text-xs leading-normal text-foreground-muted">
              {fullAccessOverrideExplanation(props.approval.fullAccessOverride, m)}
            </Text>
          ) : null}
        </Pressable>
      ) : null}
      {!canRespond ? (
        <Text className="font-sans text-sm leading-5 text-foreground-muted">
          <T>
            The provider process for this request is no longer available. Interrupt or restart the
            run to continue.
          </T>
        </Text>
      ) : null}
      {warning ? (
        <Text className="font-sans text-xs leading-normal text-warning-foreground">{warning}</Text>
      ) : null}
      {renderOptions(
        needsFullReview
          ? options.filter(
              (option) => option.decision === "decline" || option.decision === "cancel",
            )
          : options,
      )}
      {!props.canOperateThread ? (
        <Text className="font-sans text-xs text-foreground-muted">
          <T>This connection cannot respond to approvals.</T>
        </Text>
      ) : null}
      {reviewOpen ? (
        <Sheet title={gt`Approval details`} onClose={() => setReview(null)}>
          <LegendList
            data={approvalTextRanges(detailText)}
            keyExtractor={(range) => String(range.start)}
            renderScrollComponent={NativeScrollView}
            contentInsetAdjustmentBehavior="automatic"
            contentContainerStyle={{ padding: 20 }}
            estimatedItemSize={600}
            renderItem={({ item }) => (
              <ApprovalTextParts parts={approvalTextRangeParts(detailText, item)} />
            )}
            ListFooterComponent={
              <View className="gap-3 pt-4">
                {props.approval.reason ? (
                  <Text className="font-sans text-xs leading-normal text-warning-foreground">
                    {props.approval.reason}
                  </Text>
                ) : null}
                {warning ? (
                  <Text className="font-sans text-xs leading-normal text-warning-foreground">
                    {warning}
                  </Text>
                ) : null}
                {renderOptions(options)}
              </View>
            }
          />
        </Sheet>
      ) : null}
    </View>
  );
}

/**
 * One end of text too long to show in full, in a box that scrolls on its own, so the note, the
 * other end and the buttons stay within reach. The end opens on its last line.
 */
function ApprovalTextScroll(props: {
  readonly parts: ReadonlyArray<ApprovalTextPart>;
  readonly fromEnd?: boolean;
}) {
  const box = useRef<ComponentRef<typeof ScrollView>>(null);
  return (
    <ScrollView
      ref={box}
      className="max-h-40"
      nestedScrollEnabled
      onContentSizeChange={
        props.fromEnd ? () => box.current?.scrollToEnd({ animated: false }) : undefined
      }
    >
      <ApprovalTextParts parts={props.parts} />
    </ScrollView>
  );
}

function ApprovalTextParts(props: { readonly parts: ReadonlyArray<ApprovalTextPart> }) {
  return (
    <Text selectable className="font-sans text-sm leading-normal text-foreground-secondary">
      {props.parts.map((part, index) =>
        part.named ? (
          // Tinted only: a second font inside wrapped lines makes Android lay the text out shorter
          // than it draws, which cuts off its last lines.
          // oxlint-disable-next-line react/no-array-index-key -- parts never reorder and two may read alike
          <Text key={index} className="text-warning-foreground">
            {part.text}
          </Text>
        ) : (
          part.text
        ),
      )}
    </Text>
  );
}
