"use client";

import { Suspense, useSyncExternalStore, type ComponentProps } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { loginHref } from "@/lib/login-return";

type Props = Omit<ComponentProps<typeof Link>, "href" | "onNavigate">;

function subscribeToHash(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

function CurrentLoginLink(props: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const query = useSearchParams().toString();
  const hash = useSyncExternalStore(subscribeToHash, () => window.location.hash, () => "");
  const href = loginHref(pathname + (query ? "?" + query : "") + hash);

  return <Link {...props} href={href} onNavigate={event => {
    const { pathname, search, hash } = window.location;
    const currentHref = loginHref(pathname + search + hash);
    if (currentHref !== href) {
      event.preventDefault();
      router.push(currentHref);
    }
  }} />;
}

export default function LoginLink(props: Props) {
  const pathname = usePathname();
  return (
    <Suspense fallback={<Link {...props} href={loginHref(pathname)} />}>
      <CurrentLoginLink {...props} />
    </Suspense>
  );
}
