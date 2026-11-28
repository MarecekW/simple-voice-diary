import { FlexWidget, TextWidget } from "react-native-android-widget";
import { tokens } from "@repo/tokens";

import { RECORD_LINK } from "~/lib/links";

const c = tokens.color.light;

/**
 * Home-screen widget: a small recorder, the counter at the left and the record
 * key at the right, as on the deck. The whole of it opens the app into a locked recording;
 * the counter never runs here, since the app takes over at once.
 */
export function RecordWidget({ label }: { label: string }) {
  return (
    <FlexWidget
      clickAction="OPEN_URI"
      clickActionData={{ uri: RECORD_LINK }}
      accessibilityLabel={label}
      style={{
        height: "match_parent",
        width: "match_parent",
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        backgroundColor: c.card,
        borderRadius: 24,
        paddingLeft: 22,
        paddingRight: 12,
      }}
    >
      <TextWidget
        text="00:00.00"
        maxLines={1}
        style={{ fontSize: 28, fontFamily: "GeistMono_500Medium", color: c.ink }}
      />
      {/* The deck's REC key: red face, darker wall below, a white dot. */}
      <FlexWidget
        style={{
          width: 56,
          height: 56,
          justifyContent: "center",
          alignItems: "center",
          backgroundColor: c.record,
          borderRadius: 12,
          borderWidth: 2,
          borderBottomWidth: 5,
          borderColor: c.recordEdge,
        }}
      >
        <FlexWidget
          style={{ width: 18, height: 18, borderRadius: 9, backgroundColor: c.onRecord }}
        />
      </FlexWidget>
    </FlexWidget>
  );
}
