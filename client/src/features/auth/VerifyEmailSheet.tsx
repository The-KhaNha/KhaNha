import { sendEmailCode, verifyEmailCode } from '../../services/auth';
import { VerifyCodeSheet } from './VerifyCodeSheet';

interface VerifyEmailSheetProps {
  email: string;
  title?: string;
  intro?: string;
  /** The proof landed and the stored profile says so. */
  onVerified: () => void;
  /** "Verify later", Back, or the backdrop. */
  onClose: () => void;
}

/**
 * Proves the account's inbox with an emailed 6-digit code (P15 part 03), which the server checks. Used by Profile,
 * straight after sign-up, and at checkout when ordering needs it. Mount it only while it is open.
 */
export function VerifyEmailSheet({
  email,
  title = 'Verify your email',
  ...rest
}: VerifyEmailSheetProps) {
  return (
    <VerifyCodeSheet
      {...rest}
      destination={email}
      via="email"
      title={title}
      send={() => sendEmailCode(email)}
      verify={async (code) => {
        await verifyEmailCode(code);
      }}
    />
  );
}
