import { useCatalog } from "@/hooks/useCatalog";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { Hero } from "@/components/landing/Hero";
import { CompanyMarquee } from "@/components/landing/CompanyMarquee";
import { HowItWorks } from "@/components/landing/HowItWorks";
import { FeaturedCompanies } from "@/components/landing/FeaturedCompanies";
import { LatestOpportunities } from "@/components/landing/LatestOpportunities";
import { WhyMatrix } from "@/components/landing/WhyMatrix";
import { AgentsRoadmap } from "@/components/landing/AgentsRoadmap";
import { Pricing } from "@/components/landing/Pricing";
import { FinalCta } from "@/components/landing/FinalCta";

export default function Landing() {
  useDocumentTitle("");
  const { catalog } = useCatalog();
  return (
    <>
      <Hero catalog={catalog} />
      <div className="mt-16 sm:mt-20">
        <CompanyMarquee companies={catalog?.companies ?? []} />
      </div>
      <HowItWorks />
      <FeaturedCompanies catalog={catalog} />
      <LatestOpportunities catalog={catalog} />
      <WhyMatrix />
      <AgentsRoadmap />
      <Pricing />
      <FinalCta />
    </>
  );
}
