import GoogleIcon from "@thesvg/react/google";

export default function GoogleSignInButton({ label }: { label: string }) {
  return (
    <a className="google-signin-button" href="/api/v1/auth/login/google">
      <GoogleIcon className="google-signin-logo" aria-hidden="true" width={20} height={20} />
      <span>{label}</span>
    </a>
  );
}
