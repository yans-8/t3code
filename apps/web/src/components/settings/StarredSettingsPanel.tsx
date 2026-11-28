import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import { useNavigate } from "@tanstack/react-router";
import { StarIcon } from "lucide-react";
import { T, useGT, useMessages } from "gt-react";

import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { ensureLocalApi } from "../../localApi";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toggleStarredSetting } from "./SettingsDeclutter";
import {
  groupStarredSettingsByPage,
  isKnownSettingsPagePath,
  isKnownSettingsRowId,
} from "./settingsDeclutter.logic";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import {
  revealSettingsSearchTarget,
  SETTINGS_SECTION_LABELS,
  settingsForThisPlatform,
  useSearchableSetting,
  type SettingsSearchItem,
} from "./settingsSearch";
import { useAvailableSettingsSearchItems } from "./useAvailableSettingsSearchItems";

/** Every starred setting, by page, each with a link that jumps to its row. */
export function StarredSettingsPanel() {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const items = settingsForThisPlatform(useAvailableSettingsSearchItems());
  const starred = useClientSettings((settings) => settings.settingsStarred);
  const hiddenRows = useClientSettings((settings) => settings.settingsHiddenRows);
  const hiddenPages = useClientSettings((settings) => settings.settingsHiddenPages);
  const groups = groupStarredSettingsByPage(starred, items);

  const open = (item: SettingsSearchItem) => {
    const targetId = item.targetId ?? item.id;
    revealSettingsSearchTarget(targetId);
    void navigate({
      to: item.to,
      hash: targetId,
      hashScrollIntoView: false,
      state: { settingsTargetHighlight: true },
    });
  };

  return (
    <SettingsPageContainer>
      {groups.length === 0 ? (
        <p className="px-3 text-sm text-muted-foreground sm:px-4">
          <T>
            No starred settings. Hover a setting and choose its star to keep it here and mark it on
            its page.
          </T>
        </p>
      ) : (
        groups.map((group) => (
          <SettingsSection
            key={group.to}
            title={m(SETTINGS_SECTION_LABELS[group.to])}
            titleAction={
              hiddenPages.includes(group.to) ? (
                <Badge variant="outline" size="sm">
                  {gt("Hidden page")}
                </Badge>
              ) : null
            }
          >
            {group.items.map((item) => {
              const title = m(item.title);
              return (
                <SettingsRow
                  key={item.id}
                  title={title}
                  status={
                    hiddenRows.includes(item.id) ? (
                      <Badge variant="outline" size="sm">
                        {gt("Hidden", { $context: "settings search result state" })}
                      </Badge>
                    ) : undefined
                  }
                  control={
                    <>
                      <SharedTooltipTrigger
                        label={gt("Unstar")}
                        render={
                          <Button
                            size="icon-xs"
                            variant="ghost-muted"
                            aria-label={gt("Unstar {title}", { title })}
                            onClick={() => toggleStarredSetting(item.id)}
                          >
                            <StarIcon className="fill-current text-primary" />
                          </Button>
                        }
                      />
                      <Button size="xs" variant="outline" onClick={() => open(item)}>
                        {gt("Open", { $context: "verb, jumps to a setting on its page" })}
                      </Button>
                    </>
                  }
                />
              );
            })}
          </SettingsSection>
        ))
      )}
    </SettingsPageContainer>
  );
}

/** Settings > General: clears every star and hidden row and page this build knows. */
export function SettingsDeclutterResetSection() {
  const gt = useGT();
  const setting = useSearchableSetting();
  const starred = useClientSettings((settings) => settings.settingsStarred);
  const hiddenRows = useClientSettings((settings) => settings.settingsHiddenRows);
  const hiddenPages = useClientSettings((settings) => settings.settingsHiddenPages);
  const keptStarred = starred.filter((id) => !isKnownSettingsRowId(id));
  const keptHiddenRows = hiddenRows.filter((id) => !isKnownSettingsRowId(id));
  const keptHiddenPages = hiddenPages.filter((path) => !isKnownSettingsPagePath(path));
  const nothingToReset =
    keptStarred.length === starred.length &&
    keptHiddenRows.length === hiddenRows.length &&
    keptHiddenPages.length === hiddenPages.length;

  const reset = async () => {
    const confirmed = await settlePromise(() =>
      ensureLocalApi().dialogs.confirm(
        gt("Reset starred and hidden settings? Every setting and page shows again, unstarred."),
        { variant: "destructive" },
      ),
    );
    if (confirmed._tag !== "Success" || !confirmed.value) return;
    await updateClientSettings({
      settingsStarred: keptStarred,
      settingsHiddenRows: keptHiddenRows,
      settingsHiddenPages: keptHiddenPages,
    });
  };

  return (
    <SettingsSection id="settings-layout" title={gt("Settings layout")}>
      <SettingsRow
        {...setting("reset-starred-hidden-settings")}
        description={gt(
          "Unstar every setting and show every hidden setting and page. Hover a setting or page to star or hide it.",
        )}
        control={
          <Button
            size="xs"
            variant="outline"
            disabled={nothingToReset}
            onClick={() => void reset()}
          >
            {gt("Reset", { $context: "verb, clears stars and hidden settings" })}
          </Button>
        }
      />
    </SettingsSection>
  );
}
