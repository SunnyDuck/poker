export const downloadBrowserBackup = (raw: string): void => {
  const objectUrl = URL.createObjectURL(
    new Blob([raw], { type: "application/json" }),
  );
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = `poker-browser-backup-${Date.now()}.json`;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
};
