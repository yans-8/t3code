import { RadioIndicator } from "../../components/ui/RadioIndicator";
import { ChoiceRowContent, type ChoiceRowProps } from "./ThreadSettingsRows.shared";

export function ChoiceRow(props: ChoiceRowProps) {
  return (
    <ChoiceRowContent
      {...props}
      minimumHeight={56}
      leadingSelection={<RadioIndicator selected={props.selected} />}
    />
  );
}
