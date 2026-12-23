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
import { ProgressBar } from "../shared";
import { useSettings } from "../../hooks/useSettings";
import { commands } from "../../bindings";
import {
  shouldNotify,
  UPDATE_CHECK_INTERVAL_MS,
  updatesAllowedByPolicy,
} from "../../lib/updatePolicy";

const NOTIFIED_VERSION_KEY = "nova.update.notifiedVersion";

interface UpdateCheckerProps {
  className?: string;
}

const UpdateChecker: React.FC<UpdateCheckerProps> = ({ className = "" }) => {
  const { t } = useTranslation();
  // Update checking state
  const [isChecking, setIsChecking] = useState(false);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [isInstalling, setIsInstalling] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [showUpToDate, setShowUpToDate] = useState(false);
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

  const upToDateTimeoutRef = useRef<ReturnType<typeof setTimeout>>();
  const isManualCheckRef = useRef(false);
  const downloadedBytesRef = useRef(0);
  const contentLengthRef = useRef(0);

  useEffect(() => {
    // Wait for settings to load before doing anything
    if (!settingsLoaded) return;

    if (!updateChecksEnabled) {
      if (upToDateTimeoutRef.current) {
        clearTimeout(upToDateTimeoutRef.current);
      }
      setIsChecking(false);
      setUpdateAvailable(false);
      setShowUpToDate(false);
      setShowError(false);
      return;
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
      if (upToDateTimeoutRef.current) {
        clearTimeout(upToDateTimeoutRef.current);
      }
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
        setShowUpToDate(false);
        if (!isManualCheckRef.current) void announceUpdate(update.version);
      } else {
        setUpdateAvailable(false);

        if (isManualCheckRef.current) {
          setShowUpToDate(true);
          if (upToDateTimeoutRef.current) {
            clearTimeout(upToDateTimeoutRef.current);
          }
          upToDateTimeoutRef.current = setTimeout(() => {
            setShowUpToDate(false);
          }, 3000);
        }
      }
    } catch (error) {
      console.error("Failed to check for updates:", error);
      // On ne surface l'erreur que pour une vérification déclenchée par
      // l'utilisateur : la vérification automatique au lancement peut échouer
      // simplement parce que la machine est hors ligne, inutile d'alarmer.
      if (isManualCheckRef.current) {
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

  // Update status functions
  const getUpdateStatusText = () => {
    if (policyAllows === false) return t("footer.updatesManaged");
    if (!updateChecksEnabled) {
      return t("footer.updateCheckingDisabled");
    }
    if (isInstalling) {
      return downloadProgress > 0 && downloadProgress < 100
        ? t("footer.downloading", {
            progress: downloadProgress.toString().padStart(3),
          })
        : downloadProgress === 100
          ? t("footer.installing")
          : t("footer.preparing");
    }
    if (isChecking) return t("footer.checkingUpdates");
    if (showUpToDate) return t("footer.upToDate");
    // L'erreur prime sur « mise à jour disponible » : après un échec
    // d'installation, `updateAvailable` reste vrai mais on veut montrer l'échec.
    if (showError) return t("footer.updateFailed");
    if (updateAvailable) return t("footer.updateAvailableShort");
    return t("footer.checkForUpdates");
  };

  const getUpdateStatusAction = () => {
    if (!updateChecksEnabled) return undefined;
    if (showError && !isChecking && !isInstalling) return handleRetryAfterError;
    if (updateAvailable && !isInstalling) return installUpdate;
    if (!isChecking && !isInstalling && !updateAvailable)
      return handleManualUpdateCheck;
    return undefined;
  };

  const isUpdateDisabled = !updateChecksEnabled || isChecking || isInstalling;
  const isUpdateClickable =
    !isUpdateDisabled &&
    (updateAvailable || showError || (!isChecking && !showUpToDate));

  return (
    <>
      {showPortableUpdateDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <div className="bg-bg border border-border rounded-lg p-6 max-w-md w-full mx-4 space-y-4">
            <h2 className="text-base font-semibold">
              {t("footer.portableUpdateTitle")}
            </h2>
            <p className="text-sm text-text/70">
              {t("footer.portableUpdateMessage")}
            </p>
            <div className="flex gap-2 justify-end">
              <button
                className="px-3 py-1.5 text-sm rounded border border-border hover:bg-border/50 transition-colors"
                onClick={() => setShowPortableUpdateDialog(false)}
              >
                {t("common.close")}
              </button>
              <button
                className="px-3 py-1.5 text-sm rounded bg-logo-primary text-on-accent hover:bg-logo-primary/80 transition-colors"
                onClick={() => {
                  openUrl(
                    "https://github.com/Mailpro31/nova-desktop/releases/latest",
                  );
                  setShowPortableUpdateDialog(false);
                }}
              >
                {t("footer.portableUpdateButton")}
              </button>
            </div>
          </div>
        </div>
      )}
      <div className={`flex items-center gap-3 ${className}`}>
        {isUpdateClickable ? (
          <button
            onClick={getUpdateStatusAction()}
            disabled={isUpdateDisabled}
            className={`transition-colors disabled:opacity-50 tabular-nums ${
              showError
                ? "text-red-400 hover:text-red-300 font-medium"
                : updateAvailable
                  ? "text-logo-primary hover:text-logo-primary/80 font-medium"
                  : "text-text/60 hover:text-text/80"
            }`}
          >
            {getUpdateStatusText()}
          </button>
        ) : (
          <span
            className={`tabular-nums ${
              showError ? "text-red-400 font-medium" : "text-text/60"
            }`}
          >
            {getUpdateStatusText()}
          </span>
        )}

        {isInstalling && downloadProgress > 0 && downloadProgress < 100 && (
          <ProgressBar
            progress={[
              {
                id: "update",
                percentage: downloadProgress,
              },
            ]}
            size="large"
          />
        )}
      </div>
    </>
  );
};

export default UpdateChecker;
