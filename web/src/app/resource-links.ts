// Part 5: the one address of a server or a Splunk. A customer's own lives inside that customer's workspace; a shared,
// internal or unassigned one has its own page. Links use these so they land without a redirect; the old /servers/:id
// and /splunk/:id addresses forward the same way (ServerWorkspacePage, EnvironmentPage).
export const splunkHref = (id: string, customerId?: string | null) =>
  customerId ? `/customers/${customerId}/environment/splunk/${id}` : `/splunk/${id}`;
export const serverHref = (id: string, customerId?: string | null) =>
  customerId ? `/customers/${customerId}/environment/server/${id}` : `/servers/${id}`;

// "Back to …" for a link from a fleet summary (Customers' tab row) into one customer's resource.
export const FROM_SPLUNK_LIST = { label: "Splunk · all customers", to: "/splunk" };
export const FROM_SERVER_LIST = { label: "Servers · all customers", to: "/servers" };
