import { useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable, ScrollView } from "react-native";
import { SymbolView } from "../../components/ui/AppSymbol";
import { ListFilterMenu } from "../layout/workspace/ListFilterMenu";
import { PERSONAL_SHELL } from "../personal/personal-shell";
import type { EnvironmentId } from "@t3tools/contracts";
import type {
  HomeListFilterMenuEnvironment,
  HomeListFilterMenuProject,
} from "./home-list-filter-menu";

export function ThreadListFilters(props: {
  readonly environments: ReadonlyArray<HomeListFilterMenuEnvironment>;
  readonly projects: ReadonlyArray<HomeListFilterMenuProject>;
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly selectedProjectKey: string | null;
  readonly onEnvironmentChange: (environmentId: EnvironmentId | null) => void;
  readonly onProjectChange: (projectKey: string | null) => void;
  /** List padding the scroller bleeds through so pills start where row content does. */
  readonly gutter: number;
  /** A pill before the filters, such as the start menu. */
  readonly leading?: ReactNode;
}) {
  const gt = useGT();
  const selectedEnvironment = props.environments.find(
    (environment) => environment.environmentId === props.selectedEnvironmentId,
  );
  const selectedProject = props.projects.find(
    (project) => project.key === props.selectedProjectKey,
  );
  const active = selectedEnvironment !== undefined || selectedProject !== undefined;
  if (PERSONAL_SHELL) {
    const filters = [selectedEnvironment?.label, selectedProject?.label].filter(Boolean);
    return (
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ marginHorizontal: -props.gutter, overflow: "visible" }}
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 2, paddingBottom: 10, gap: 8 }}
      >
        {props.leading}
        <ListFilterMenu
          label={active ? filters.join(" · ") : gt`Filter threads`}
          accessibilityLabel={[gt`Filter threads`, ...filters].join(", ")}
          active={active}
          icon
          actions={[
            {
              id: "environment",
              title: gt`Filter threads by environment`,
              subactions: [
                {
                  id: "environment:all",
                  title: gt`All environments`,
                  state: props.selectedEnvironmentId === null ? "on" : "off",
                },
                ...props.environments.map((env) => ({
                  id: "environment:" + JSON.stringify(env.environmentId),
                  title: env.label,
                  state:
                    env.environmentId === props.selectedEnvironmentId
                      ? ("on" as const)
                      : ("off" as const),
                })),
              ],
            },
            {
              id: "project",
              title: gt`Filter threads by project`,
              subactions: [
                {
                  id: "project:all",
                  title: gt`All projects`,
                  state: props.selectedProjectKey === null ? "on" : "off",
                },
                ...props.projects.map((project) => ({
                  id: "project:" + JSON.stringify(project.key),
                  title: project.label,
                  state:
                    project.key === props.selectedProjectKey ? ("on" as const) : ("off" as const),
                })),
              ],
            },
            ...(props.selectedEnvironmentId !== null || props.selectedProjectKey !== null
              ? [{ id: "reset", title: gt`Reset thread filters`, image: "xmark.circle" }]
              : []),
          ]}
          onSelect={(id) => {
            if (id === "reset") {
              props.onEnvironmentChange(null);
              props.onProjectChange(null);
            } else if (id === "environment:all") props.onEnvironmentChange(null);
            else if (id === "project:all") props.onProjectChange(null);
            else if (id.startsWith("environment:")) {
              const env = props.environments.find(
                (candidate) => "environment:" + JSON.stringify(candidate.environmentId) === id,
              );
              if (env) props.onEnvironmentChange(env.environmentId);
            } else if (id.startsWith("project:")) {
              const project = props.projects.find(
                (candidate) => "project:" + JSON.stringify(candidate.key) === id,
              );
              if (project) props.onProjectChange(project.key);
            }
          }}
        />
      </ScrollView>
    );
  }
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ marginHorizontal: -props.gutter, overflow: "visible" }}
      contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 2, paddingBottom: 10, gap: 8 }}
    >
      {props.leading}
      <ListFilterMenu
        label={selectedEnvironment?.label ?? gt`All environments`}
        accessibilityLabel={gt`Filter threads by environment`}
        active={selectedEnvironment !== undefined}
        actions={[
          {
            id: "all",
            title: gt`All environments`,
            state: props.selectedEnvironmentId === null ? "on" : "off",
          },
          ...props.environments.map((environment) => ({
            id: JSON.stringify(environment.environmentId),
            title: environment.label,
            state:
              environment.environmentId === props.selectedEnvironmentId
                ? ("on" as const)
                : ("off" as const),
          })),
        ]}
        onSelect={(id) => {
          if (id === "all") props.onEnvironmentChange(null);
          else {
            const environment = props.environments.find(
              (candidate) => JSON.stringify(candidate.environmentId) === id,
            );
            if (environment) props.onEnvironmentChange(environment.environmentId);
          }
        }}
      />
      <ListFilterMenu
        label={selectedProject?.label ?? gt`All projects`}
        accessibilityLabel={gt`Filter threads by project`}
        active={selectedProject !== undefined}
        actions={[
          {
            id: "all",
            title: gt`All projects`,
            state: props.selectedProjectKey === null ? "on" : "off",
          },
          ...props.projects.map((project) => ({
            id: JSON.stringify(project.key),
            title: project.label,
            state: project.key === props.selectedProjectKey ? ("on" as const) : ("off" as const),
          })),
        ]}
        onSelect={(id) => {
          if (id === "all") props.onProjectChange(null);
          else {
            const project = props.projects.find(
              (candidate) => JSON.stringify(candidate.key) === id,
            );
            if (project) props.onProjectChange(project.key);
          }
        }}
      />
      {props.selectedEnvironmentId !== null || props.selectedProjectKey !== null ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Reset thread filters`}
          hitSlop={6}
          className="h-8 w-8 items-center justify-center"
          onPress={() => {
            props.onEnvironmentChange(null);
            props.onProjectChange(null);
          }}
        >
          <SymbolView name="xmark.circle.fill" size={18} tintColorClassName="accent-icon-muted" />
        </Pressable>
      ) : null}
    </ScrollView>
  );
}
