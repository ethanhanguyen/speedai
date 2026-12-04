// speedaitech.com — the Speed AI services site.
// Positioning: "Anyone can build an AI demo. We make it production-ready."
// Every block hangs off the four standards; every claim is a commitment or a
// demonstrated standard; zero performance figures anywhere (see the footer's
// "How we make claims").
import { Hero } from "@/components/hero";
import { Reality } from "@/components/reality";
import { Standards } from "@/components/standards";
import { Proof } from "@/components/proof";
import { Founder } from "@/components/founder";
import { CallToAction } from "@/components/cta";

export default function Home(): React.ReactElement {
  return (
    <>
      <Hero />
      <Reality />
      <Standards />
      <Proof />
      <Founder />
      <CallToAction />
    </>
  );
}