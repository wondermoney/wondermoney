/** Field chrome shared by Input, Select and Textarea. Hover keeps a full-contrast
 * boundary. Invalid and disabled fields keep their own stroke under the pointer. */
const fieldFrame =
  "ring-offset-background flex w-full rounded-md border transition-[border-color] duration-[var(--duration-micro)] ease-out";

export const fieldControl = `${fieldFrame} border-input hover:border-ring disabled:hover:border-input aria-[invalid=true]:border-destructive-text aria-[invalid=true]:hover:border-destructive-text px-4 py-2 text-base lg:text-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 aria-[invalid=true]:focus-visible:ring-destructive-text disabled:cursor-not-allowed disabled:opacity-50`;

/** The wrapper owns the border when the input shares it with another control. */
export const fieldGroup = `${fieldFrame} border-input hover:border-ring data-[disabled=true]:hover:border-input has-[[aria-invalid=true]]:border-destructive-text has-[[aria-invalid=true]]:hover:border-destructive-text has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2 has-[[aria-invalid=true]]:has-[:focus-visible]:ring-destructive-text data-[disabled=true]:cursor-not-allowed data-[disabled=true]:opacity-50`;
