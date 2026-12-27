import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { ScrollView } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Section } from "~/components/screen";
import { TopBar } from "~/components/top-bar";
import { Button } from "~/components/ui/button";
import { Field } from "~/components/ui/field";
import { Text } from "~/components/ui/text";
import { useSession } from "~/lib/diary";
import { useChangePassword } from "~/lib/use-change-password";

/** Change the account's password. The server then signs the other devices out. */
export default function PasswordScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const session = useSession();
  const form = useChangePassword(session, {
    wrongPassword: t("password.wrong"),
    onChanged: () => router.back(),
  });
  if (session === null) return null;

  return (
    <SafeAreaView className="flex-1 bg-surface" edges={["bottom", "left", "right"]}>
      <TopBar title={t("password.change")} />
      <ScrollView contentContainerClassName="gap-3 p-4" keyboardShouldPersistTaps="handled">
        <Section title={t("password.section")}>
          <Field
            label={t("password.currentOwn")}
            value={form.current}
            onChangeText={form.setCurrent}
            secureTextEntry
            autoCapitalize="none"
          />
          <Field
            label={t("password.next")}
            value={form.next}
            onChangeText={form.setNext}
            secureTextEntry
            autoCapitalize="none"
          />
          <Button
            label={t("password.submit")}
            variant="accent"
            loading={form.busy}
            disabled={!form.ready}
            fullWidth
            onPress={() => void form.submit()}
          />
        </Section>
        <Text className="px-1 text-caption text-muted">{t("password.otherDevices")}</Text>
      </ScrollView>
    </SafeAreaView>
  );
}
