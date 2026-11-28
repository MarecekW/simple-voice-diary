import type { WidgetTaskHandlerProps } from "react-native-android-widget";

import { resources } from "~/lib/i18n/resources";
import { RecordWidget } from "./record-widget";

/** Runs headless, without React context, so the label comes straight from the catalog. */
export async function widgetTaskHandler(props: WidgetTaskHandlerProps): Promise<void> {
  if (props.widgetAction === "WIDGET_DELETED") return;
  props.renderWidget(<RecordWidget label={resources.en.translation.widget.record} />);
}
