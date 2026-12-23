import React, { useState, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { check } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from "@tauri-apps/plugin-notification";
import { openUrl } from "@tauri-apps/plugin-opener";
import { toast } from "sonner";
import { Download } from "@/components/icons/iconsax";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { useSettings } from "../../hooks/useSettings";
import { commands } from "../../bindings";
import {
  shouldNotify,
  UPDATE_CHECK_INTERVAL_MS,
  updatesAllowedByPolicy,
} from "../../lib/updatePolicy";

const NOTIFIED_VERSION_KEY = "nova.update.notifiedVersion";

const CHECK_TOAST = "update-check";

/**
 * Les mises à jour. Monté une seule fois, au bas du menu : la ligne n'apparaît
 * que s'il y a quelque chose à faire. Une vérification demandée (réglages,
 * zone de notification) répond par une notification.
 */
const UpdateChecker: React.FC = () => {
  const { t } = useTranslation();
  // Update checking state
  const [isChecking, setIsChecking] = useState(false);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [isInstalling, setIsInstalling] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(0);
  // Un échec de vérification ou d'installation doit rester visible (et
  // réessayable) plutôt que de retomber silencieusement sur l'état de repos —
  // sinon une mise à jour ratée est indiscernable d'un « rien à faire ».
  const [showError, setShowError] = useState(false);
  const [showPortableUpdateDialog, setShowPortableUpdateDialog] =
    useState(false);

  const { settings, isLoading } = useSettings();
  // La politique de la DSI (stratégie machine) passe avant le réglage de
  // l'élève : en `manual`, l'école déploie elle-même chaque version.
  const [policyAllows, setPolicyAllows] = useState<boolean | null>(null);
  useEffect(() => {
    invoke<{ update_policy?: string | null }>("get_deployment_state")
      .then((state) =>
        setPolicyAllows(updatesAllowedByPolicy(state?.update_policy)),
      )
      // Sans état de déploiement lisible, le poste n'est pas géré : il prévient.
      .catch(() => setPolicyAllows(true));
  }, []);
  const settingsLoaded =
    !isLoading && settings !== null && policyAllows !== null;
  const updateChecksEnabled =
    (settings?.update_checks_enabled ?? false) && policyAllows === true;

  const isManualCheckRef = useRef(false);
  const downloadedBytesRef = useRef(0);
  const contentLengthRef = useRef(0);

  useEffect(() => {
    // Wait for settings to load before doing anything
    if (!settingsLoaded) return;

    if (!updateChecksEnabled) {
      setIsChecking(false);
      setUpdateAvailable(false);
      setShowError(false);
      // Une demande reçoit toujours une réponse, même « c'est l'école ».
      const refused = listen("check-for-updates", () => {
        toast.info(
          t(
            policyAllows
              ? "footer.updateCheckingDisabled"
              : "footer.updatesManaged",
          ),
          { id: CHECK_TOAST },
        );
      });
      return () => {
        refused.then((fn) => fn());
      };
    }

    checkForUpdates();
    const periodic = setInterval(
      () => checkForUpdates(),
      UPDATE_CHECK_INTERVAL_MS,
    );

    // Listen for update check events
    const updateUnlisten = listen("check-for-updates", () => {
      handleManualUpdateCheck();
    });

    return () => {
      clearInterval(periodic);
      updateUnlisten.then((fn) => fn());
    };
  }, [settingsLoaded, updateChecksEnabled]);

  // La requête vers GitHub (redirection releases/latest → asset, réseau
  // mobile, coupure passagère) peut échouer ponctuellement : on réessaie
  // quelques fois avec un léger délai avant de considérer la vérification en
  // échec, pour ne pas afficher « Échec de la mise à jour » sur un simple
  // hoquet réseau alors que l'app est en fait déjà à jour.
  const checkWithRetry = async (attempts = 3) => {
    let lastError: unknown;
    for (let i = 0; i < attempts; i++) {
      try {
        return await check();
      } catch (error) {
        lastError = error;
        if (i < attempts - 1) {
          await new Promise((resolve) => setTimeout(resolve, 1200 * (i + 1)));
        }
      }
    }
    throw lastError;
  };

  // Update checking functions
  const checkForUpdates = async () => {
    if (!updateChecksEnabled || isChecking) return;

    try {
      setIsChecking(true);
      setShowError(false);
      const update = await checkWithRetry();

      if (update) {
        setUpdateAvailable(true);
        if (isManualCheckRef.current)
          toast.success(t("footer.updateAvailableShort"), { id: CHECK_TOAST });
        else void announceUpdate(update.version);
      } else {
        setUpdateAvailable(false);

        if (isManualCheckRef.current)
          toast.success(t("footer.upToDate"), { id: CHECK_TOAST });
      }
    } catch (error) {
      console.error("Failed to check for updates:", error);
      // On ne surface l'erreur que pour une vérification déclenchée par
      // l'utilisateur : la vérification automatique au lancement peut échouer
      // simplement parce que la machine est hors ligne, inutile d'alarmer.
      if (isManualCheckRef.current) {
        toast.dismiss(CHECK_TOAST);
        setShowError(true);
      }
    } finally {
      setIsChecking(false);
      isManualCheckRef.current = false;
    }
  };

  // Nova vit dans la zone de notification : sans notification, l'élève ne
  // verrait la mise à jour qu'en ouvrant la fenêtre, ce qu'il fait rarement.
  const announceUpdate = async (version: string) => {
    try {
      let last: string | null = null;
      try {
        last = localStorage.getItem(NOTIFIED_VERSION_KEY);
      } catch {
        // Stockage indisponible : prévenir quand même.
      }
      if (!shouldNotify(version, last)) return;
      const granted =
        (await isPermissionGranted()) ||
        (await requestPermission()) === "granted";
      if (!granted) return;
      sendNotification({
        title: t("footer.updateNotificationTitle"),
        body: t("footer.updateNotificationBody", { version }),
      });
      try {
        localStorage.setItem(NOTIFIED_VERSION_KEY, version);
      } catch {
        // Sans mémoire, la notification reviendra : c'est sans danger.
      }
    } catch (error) {
      console.error("Failed to announce update:", error);
    }
  };

  const handleManualUpdateCheck = () => {
    if (!updateChecksEnabled) return;
    isManualCheckRef.current = true;
    toast.loading(t("footer.checkingUpdates"), { id: CHECK_TOAST });
    checkForUpdates();
  };

  const installUpdate = async () => {
    if (!updateChecksEnabled) return;

    const portable = await commands.isPortable();
    if (portable) {
      setShowPortableUpdateDialog(true);
      return;
    }

    try {
      setIsInstalling(true);
      setShowError(false);
      setDownloadProgress(0);
      downloadedBytesRef.current = 0;
      contentLengthRef.current = 0;
      const update = await checkWithRetry();

      if (!update) {
        console.log("No update available during install attempt");
        return;
      }

      await update.downloadAndInstall((event) => {
        switch (event.event) {
          case "Started":
            downloadedBytesRef.current = 0;
            contentLengthRef.current = event.data.contentLength ?? 0;
            break;
          case "Progress":
            downloadedBytesRef.current += event.data.chunkLength;
            const progress =
              contentLengthRef.current > 0
                ? Math.round(
                    (downloadedBytesRef.current / contentLengthRef.current) *
                      100,
                  )
                : 0;
            setDownloadProgress(Math.min(progress, 100));
            break;
        }
      });
      await relaunch();
    } catch (error) {
      console.error("Failed to install update:", error);
      // L'utilisateur a explicitement lancé l'installation : on montre
      // toujours l'échec (avec réessai), jamais de retour silencieux.
      setShowError(true);
    } finally {
      setIsInstalling(false);
      setDownloadProgress(0);
      downloadedBytesRef.current = 0;
      contentLengthRef.current = 0;
    }
  };

  // Réessaie après un échec : relance l'installation si une mise à jour est
  // connue, sinon relance une vérification. Efface d'abord l'état d'erreur.
  const handleRetryAfterError = () => {
    if (!updateChecksEnabled) return;
    setShowError(false);
    if (updateAvailable) {
      installUpdate();
    } else {
      handleManualUpdateCheck();
    }
  };

  // L'échec prime sur « mise à jour disponible » : après une installation
  // ratée, la mise à jour existe toujours, mais c'est l'échec qu'il faut voir.
  const label = isInstalling
    ? downloadProgress === 100
      ? t("footer.installing")
      : downloadProgress > 0
        ? t("footer.downloading", { progress: downloadProgress })
        : t("footer.preparing")
    : showError
      ? t("footer.updateFailed")
      : t("footer.updateAvailableShort");

  return (
    <>
      <Dialog
        open={showPortableUpdateDialog}
        onOpenChange={setShowPortableUpdateDialog}
        title={t("footer.portableUpdateTitle")}
        description={t("footer.portableUpdateMessage")}
        closeLabel={t("common.close")}
        footer={
          <Button
            variant="primary"
            onClick={() => {
              openUrl(
                "https://github.com/Mailpro31/nova-desktop/releases/latest",
              );
              setShowPortableUpdateDialog(false);
            }}
          >
            {t("footer.portableUpdateButton")}
          </Button>
        }
      />
      {(updateAvailable || isInstalling || showError) && (
        <button
          type="button"
          onClick={showError ? handleRetryAfterError : installUpdate}
          disabled={isInstalling || isChecking}
          className={`nova-pop-in relative mb-1.5 flex min-h-10 w-full shrink-0 cursor-pointer items-center gap-[11px] overflow-hidden rounded-chip bg-hover px-3 py-2 text-start text-[13px] font-[610] leading-snug tabular-nums disabled:cursor-default ${
            showError ? "text-danger" : "text-accent"
          }`}
        >
          <Download size={19} aria-hidden="true" className="shrink-0" />
          <span className="min-w-0">{label}</span>
          {isInstalling && (
            <span
              aria-hidden="true"
              className="absolute inset-x-0 bottom-0 h-[3px] origin-left bg-accent transition-transform rtl:origin-right"
              style={{ transform: `scaleX(${downloadProgress / 100})` }}
            />
          )}
        </button>
      )}
    </>
  );
};

export default UpdateChecker;
