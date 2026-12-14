import { onBeforeUnmount, onMounted, ref } from "vue";

const cameraErrorMessage = (error: unknown) => {
  const name = error instanceof Error ? error.name : "";
  if (
    ["NotAllowedError", "PermissionDeniedError", "SecurityError"].includes(name)
  ) {
    return "Нет доступа к камере. Разрешите его в настройках сайта в браузере и подключитесь снова.";
  }
  if (
    ["NotFoundError", "DevicesNotFoundError", "OverconstrainedError"].includes(
      name,
    )
  ) {
    return "Камера не найдена. Подключите её или выберите другое устройство.";
  }
  if (["NotReadableError", "TrackStartError", "AbortError"].includes(name)) {
    return "Не удалось запустить камеру. Проверьте подключение и не занята ли она другим приложением.";
  }
  return "Не удалось запустить видео с камеры. Попробуйте подключиться снова.";
};

export const useCamera = () => {
  const video = ref<HTMLVideoElement | null>(null);
  const devices = ref<MediaDeviceInfo[]>([]);
  const selectedDevice = ref("");
  const connecting = ref(false);
  const active = ref(false);
  const error = ref("");
  const width = ref(1280);
  const height = ref(720);
  let stream: MediaStream | null = null;
  let requestId = 0;
  let disposed = false;

  const refreshDevices = async () => {
    try {
      const list = await navigator.mediaDevices?.enumerateDevices();
      if (disposed) return;
      devices.value = (list ?? []).filter(
        (device) => device.kind === "videoinput",
      );
      if (
        !active.value &&
        !devices.value.some(
          (device) => device.deviceId === selectedDevice.value,
        )
      )
        selectedDevice.value = "";
    } catch {
      // Enumeration may be denied before permission; connecting still requests access.
    }
  };

  const releaseStream = () => {
    if (video.value) video.value.srcObject = null;
    stream?.getTracks().forEach((track) => track.stop());
    stream = null;
    active.value = false;
  };
  const stop = () => {
    requestId++;
    connecting.value = false;
    releaseStream();
  };
  const start = async () => {
    stop();
    error.value = "";
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      error.value =
        "Для камеры откройте сайт через HTTPS или localhost в браузере с поддержкой камеры.";
      return;
    }
    const currentRequest = requestId;
    connecting.value = true;
    try {
      const nextStream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          ...(selectedDevice.value
            ? { deviceId: { exact: selectedDevice.value } }
            : { facingMode: { ideal: "environment" } }),
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      });
      // A late permission response must not keep the camera alive after navigation/stop.
      if (disposed || currentRequest !== requestId) {
        nextStream.getTracks().forEach((track) => track.stop());
        return;
      }
      stream = nextStream;
      const track = stream.getVideoTracks()[0];
      if (!track || !video.value) throw new Error("No video track");
      track.addEventListener(
        "ended",
        () => {
          if (stream !== nextStream) return;
          stop();
          error.value =
            "Камера отключена или доступ к ней отозван. Подключитесь снова.";
          void refreshDevices();
        },
        { once: true },
      );
      video.value.srcObject = stream;
      await video.value.play();
      if (disposed || currentRequest !== requestId) return;
      width.value = video.value.videoWidth;
      height.value = video.value.videoHeight;
      selectedDevice.value =
        track.getSettings().deviceId ?? selectedDevice.value;
      active.value = true;
      await refreshDevices();
    } catch (cause) {
      if (disposed || currentRequest !== requestId) return;
      releaseStream();
      error.value = cameraErrorMessage(cause);
    } finally {
      if (currentRequest === requestId) connecting.value = false;
    }
  };

  onMounted(() => {
    void refreshDevices();
    navigator.mediaDevices?.addEventListener("devicechange", refreshDevices);
  });
  onBeforeUnmount(() => {
    disposed = true;
    stop();
    navigator.mediaDevices?.removeEventListener("devicechange", refreshDevices);
  });

  return {
    video,
    devices,
    selectedDevice,
    connecting,
    active,
    error,
    width,
    height,
    start,
    stop,
  };
};
