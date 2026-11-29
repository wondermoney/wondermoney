import type { WelcomeEmailProps } from "../src/types";

import WelcomePreview from "./welcome";

/** The welcome email on a server without a support inbox: no paragraph inviting a reply. */
function WelcomeNoReplyPreview(props: WelcomeEmailProps) {
  return <WelcomePreview {...props} />;
}

WelcomeNoReplyPreview.PreviewProps = {
  ...WelcomePreview.PreviewProps,
  replyEnabled: false,
} satisfies WelcomeEmailProps;

export default WelcomeNoReplyPreview;
