// A test system with a self-signed certificate, such as an SAP Cloud Appliance Library appliance
// reached by its IP address. The setting SAP_SELF_SIGNED_HOST names that host. The browsers of a
// system that signs in with the SAP login skip the certificate check while the system's address is
// on that host: pointing the address at another system ends the exception by itself, and other
// systems (Ariba) are never affected. Once on, the check is off for that browser as a whole
// (Playwright's ignoreHTTPSErrors), so it also accepts a bad certificate of any other address the
// system's pages reach. Pinning the appliance's key would be narrower, but the WebGUI recorder
// (Playwright-SAP's codegen) cannot pass the Chromium option for it, and Chromium takes no CA file.
// So the exception is only for hosts that have no way to a proper certificate: an IP address, or a
// name that exists only inside a network. A host with a public name gets a certificate for it.
// No imports: the test app bundles this file (setting-value.ts, recorder.ts).

/** The setting that holds the host whose self-signed certificate is accepted. */
export const SELF_SIGNED_SETTING = 'SAP_SELF_SIGNED_HOST';

const asHost = (value: string) => value.trim().toLowerCase();

/** Top-level names that exist only inside a network (RFC 6761, RFC 6762, RFC 8375, ICANN). */
const INTERNAL = /\.(?:local|localhost|internal|intranet|lan|home\.arpa|corp|test|invalid)$/;

/** An IPv4 or IPv6 address, or a name that no public certificate authority signs for. */
function isAddressOrInternalName(hostname: string): boolean {
	if (hostname.startsWith('[') || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname)) return true;
	return !hostname.includes('.') || INTERNAL.test(hostname);
}

/** Why `value` cannot be the host of SAP_SELF_SIGNED_HOST, or undefined when it can. */
export function selfSignedHostProblem(value: string): string | undefined {
	const host = asHost(value);
	const url = URL.canParse(`https://${host}/`) ? new URL(`https://${host}/`) : undefined;
	if (!host || url?.hostname !== host || url.port)
		return `${SELF_SIGNED_SETTING} must be a host name or IP address only, without https://, port or path, for example 203.0.113.10.`;
	if (!isAddressOrInternalName(host))
		return `${SELF_SIGNED_SETTING} must be an IP address or a name inside your network (one word, or ending in .local, .internal or the like). ${host} is a public name: give that system a certificate for it instead of switching the check off.`;
	return undefined;
}

/**
 * Whether the browser for `address` accepts a self-signed certificate: it is an https:// address
 * on `host`, the value of SAP_SELF_SIGNED_HOST, and that value is one the setting accepts (a value
 * from the environment file has passed no other check). False when either is missing.
 */
export function acceptsSelfSigned(address: string | undefined, host: string | undefined): boolean {
	if (!address || !host || !URL.canParse(address) || selfSignedHostProblem(host)) return false;
	const url = new URL(address);
	return url.protocol === 'https:' && url.hostname === asHost(host);
}
