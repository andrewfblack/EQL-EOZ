# Eye of Zomm for iPhone and iPad

The SwiftUI companion shows the desktop session's zone, latest logged `/loc`,
damage dealt, personal kills and loot total. This first version doesn't port
maps, catalog browsing, log import, overlays or wiki contributions. It only
reads a small snapshot of the session the desktop already follows.

## Connect on your local network

1. Put the iPhone/iPad and the Eye of Zomm PC on the same trusted private IPv4
   subnet. The PC can be on Ethernet and the mobile device on Wi-Fi.
2. On the PC, open **Settings → Game setup → Companion Connect**, choose the
   Wi-Fi or Ethernet adapter, and select **Start sharing**. If the PC firewall
   blocks access, allow TCP 53149 only on the private network/local subnet.
   Don't forward the port through your router.
3. Select **Copy pairing code**. Transfer it privately to the mobile device;
   the code grants access to anyone who already has network reach to the PC.
   In the SwiftUI app, tap **Paste pairing code** and allow local-network access.
4. Keep Eye of Zomm running on the PC. The companion reads snapshots while in
   the foreground only. You can select **Stop sharing** to close the listener,
   or **Replace code** to revoke all old copies without stopping it. Restarting
   the desktop app returns sharing to Off. The phone does not save the code.

If you change networks or the PC's address changes, stop sharing, select
**Refresh adapters**, then start again and use a fresh
code. Guest Wi-Fi can prevent devices from seeing each other. On iOS, check
**Settings → Privacy & Security → Local Network** if permission was denied.
No relay, proxy, internet connection, account or automatic discovery is needed.

## Build and test

Requires Xcode 16+, XcodeGen, and iOS/iPadOS 17+. From the repository root:

```sh
cd ios
swift test
xcodegen generate
open EyeOfZomm.xcodeproj
```

Choose a development signing team in Xcode to run on a device. CI builds the
unsigned simulator app. `node --test tests/companion-host.mjs` (repository root,
after `npm ci`) tests the desktop API on a private interface when one exists.

### Device acceptance checklist

- On iPhone and iPad, pair on the same LAN, then generate `/who`, `/loc`, combat
  and loot on the desktop. Confirm values match, including Y, X, Z order.
- Switch logs, disable Combat/Drops, and clear the desktop session. Confirm the
  location follows the selected log, disabled totals are hidden, and session
  totals clear when the desktop session resets. Background and foreground the phone to verify polling
  stops and resumes without persisting credentials to disk.
- Stop desktop sharing, then start again. Verify the old code no longer works
  and the new one does. Check the UI on denied local-network permission and on
  a Wi-Fi network that isolates devices.

## Protocol and boundary

`EOZ1 <private-ip>:53149 <certificate-sha256> <bearer-token>` pairs the client to
one desktop. The listener uses TLS on one selected private IPv4 address and
rejects peers outside that adapter's subnet. The client accepts only the exact
certificate in the code and won't follow HTTP redirects. The server exposes
only `GET /companion/v1/session`; the existing desktop HTTP and IPC capabilities
stay separate. Stale renderer snapshots expire after ten seconds. The generated
certificate and bearer key live in memory on the desktop. The app uses ATS
exceptions limited to the three private IPv4 ranges to allow pinned local TLS;
the client never builds a plaintext URL.
