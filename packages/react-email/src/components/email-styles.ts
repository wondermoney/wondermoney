/** React Email inlines these pixel values so the layout is independent of the client font size. */
const frame = "border-t-[3px] border-solid border-x-0 border-b-0 bg-white p-[24px]";

export const emailStyles = {
  body: "m-0 bg-[#f7f8fa] px-[12px] py-[24px] font-sans text-[#111111]",
  frame,
  brandedFrame: `${frame} border-[#6044b5]`,
  panel: "rounded-[8px] border border-solid border-[#e5e7eb] bg-white p-[16px]",
  action: "mt-[24px] box-border rounded-[6px] bg-[#6044b5] px-[24px] py-[12px] text-center font-sans text-[15px] font-semibold leading-[20px] text-white no-underline",
  footer: "px-[24px] pb-[8px] pt-[24px] text-center",
};
