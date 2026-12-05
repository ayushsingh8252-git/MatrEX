import { useCatalog } from "@/hooks/useCatalog";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { Hero } from "@/components/landing/Hero";
import { CompanyMarquee } from "@/components/landing/CompanyMarquee";
import { AgentsRoadmap } from "@/components/landing/AgentsRoadmap";
import { HowItWorks } from "@/components/landing/HowItWorks";
import { FeaturedCompanies } from "@/components/landing/FeaturedCompanies";
import { LatestOpportunities } from "@/components/landing/LatestOpportunities";
import { FinalCta } from "@/components/landing/FinalCta";
import { LandingFloaters } from "@/components/landing/LandingFloaters";

export default function Landing() {
  useDocumentTitle("");
  const { catalog } = useCatalog();
  return (
    <>
      <Hero catalog={catalog} />
      <div className="mt-4 sm:mt-8">
        <CompanyMarquee companies={catalog?.companies ?? []} />
      </div>
      <AgentsRoadmap />
      <HowItWorks />
      <FeaturedCompanies catalog={catalog} />
      <LatestOpportunities catalog={catalog} />
      <FinalCta />
      <LandingFloaters />
    </>
  );
}
