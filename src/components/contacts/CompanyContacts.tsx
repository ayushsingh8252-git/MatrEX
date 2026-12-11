import { Link } from "react-router";
import { useAsync } from "@/hooks/useAsync";
import { api, type CompanyContact } from "@/services/api";
import { Card, CardHeader } from "@/components/ui/Card";
import { ContactList } from "@/components/contacts/ContactList";
import { formatRelative } from "@/lib/date";
import { useState, useEffect } from "react";

/** Company page: the contacts it publishes on its own site. */
export function CompanyContacts({ companyId, company }: { companyId: string; company: string }) {
  const { data } = useAsync(() => api.companyContacts(companyId), [companyId]);
  const [contacts, setContacts] = useState<CompanyContact[]>([]);
  useEffect(() => setContacts(data?.contacts ?? []), [data]);
  if (!data) return null;
  return (
    <Card>
      <CardHeader
        title="Contacts"
        description={data.checkedAt ? `From ${company}'s own website, checked ${formatRelative(data.checkedAt)}` : "Not checked yet"}
      />
      <div className="px-5 pb-4">
        {contacts.length === 0 ? (
          <p className="py-2 text-[12.5px] text-ink-500">{data.checkedAt ? `${company} doesn't publish an HR or careers contact on its website.` : "MATRIX hasn't read this company's website for contacts yet."}</p>
        ) : (
          <ContactList contacts={contacts} company={company} onChange={(c) => setContacts((l) => l.map((x) => (x.id === c.id ? c : x)))} />
        )}
        <p className="mt-2 text-[11px] text-ink-400">
          Is one of these yours and you'd like it removed? <Link to="/remove-contact" className="underline hover:text-ink-700">Ask for removal</Link>.
        </p>
      </div>
    </Card>
  );
}
