// Small status message shown in the footer after exports or errors.

export const toast = $state({ text: '', error: false, id: 0 });

export function notify(text: string, error = false) {
  toast.text = text;
  toast.error = error;
  const id = ++toast.id;
  setTimeout(() => {
    if (toast.id === id) toast.text = '';
  }, 5000);
}
