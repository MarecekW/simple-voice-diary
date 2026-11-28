import { useTranslation } from "react-i18next";

import { FormScreen, Section } from "~/components/screen";
import { Button } from "~/components/ui/button";
import { Field } from "~/components/ui/field";
import { useSession } from "~/lib/diary";
import { closeEngine } from "~/lib/engine";
import { setSession, updateSession } from "~/lib/session";
import { useChangePassword } from "~/lib/use-change-password";

const signOut = (): void => {
  closeEngine();
  setSession(null);
};

/** What stands between signing in with a temporary password and the diary: choosing one's own. */
export default function TemporaryPasswordScreen() {
  const { t } = useTranslation();
  const session = useSession();
  const form = useChangePassword(session, {
    wrongPassword: t("password.wrongCurrent"),
    onChanged: () => updateSession({ mustChangePassword: false }),
    onSignedOut: signOut,
  });
  if (session === null) return null;

  return (
    <FormScreen title={t("password.title")} intro={t("password.intro")}>
      <Section title={t("password.section")}>
        <Field
          label={t("password.current")}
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
          onPress={() => void form.submit()}
          loading={form.busy}
          disabled={!form.ready}
          fullWidth
        />
      </Section>
      <Button label={t("common.signOut")} variant="flat" onPress={signOut} fullWidth />
    </FormScreen>
  );
}
