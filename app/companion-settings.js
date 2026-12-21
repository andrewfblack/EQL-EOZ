export function bindCompanionSettings({ api, getSession, root = document }) {
    const panel = root.querySelector('#companion-settings');
    if (!api || !panel) return;
    const status = panel.querySelector('#companion-status');
    const toggle = panel.querySelector('#companion-toggle');
    const copy = panel.querySelector('#companion-copy');
    const rotate = panel.querySelector('#companion-rotate');
    const adapter = panel.querySelector('#companion-adapter');
    const refresh = panel.querySelector('#companion-refresh');
    let enabled = false, busy = false, heartbeat;

    function show(state, message) {
        enabled = state.enabled;
        clearTimeout(heartbeat);
        if (enabled) pulse();
        const selected = state.address || adapter.value;
        const choices = (state.adapters ?? []).map(({label,address}) => {
            const option = root.createElement('option');
            option.value = address;
            option.textContent = `${label} (${address})`;
            return option;
        });
        adapter.replaceChildren(...choices);
        if (choices.some(option => option.value === selected)) adapter.value = selected;
        status.textContent = message || (enabled ? `Sharing on ${state.address}` : choices.length ? 'Off' : 'No private IPv4 adapter found.');
        toggle.textContent = enabled ? 'Stop sharing' : 'Start sharing';
        copy.hidden = rotate.hidden = !enabled;
        adapter.disabled = enabled;
        panel.hidden = false;
    }

    function pulse() {
        if (!enabled) return;
        void api.publish(getSession()).catch(() => {});
        heartbeat = setTimeout(pulse, 2000);
    }

    async function action(run, message) {
        if (busy) return;
        busy = toggle.disabled = copy.disabled = rotate.disabled = refresh.disabled = true;
        try { show(await run(), message); }
        catch (error) {
            const state = await api.status().catch(() => ({ enabled:false }));
            show(state, error.message);
        } finally { busy = toggle.disabled = copy.disabled = rotate.disabled = refresh.disabled = false; }
    }

    toggle.addEventListener('click', () => void action(enabled ? api.stop : async () => {
        const state = await api.status();
        if (!state.adapters.some(entry => entry.address === adapter.value)) {
            throw new Error('Select a current private network adapter.');
        }
        return api.start(adapter.value);
    }));
    refresh.addEventListener('click', () => void action(api.status));
    rotate.addEventListener('click', () => void action(api.rotate, 'Pairing code replaced. Copy the new code to reconnect.'));
    copy.addEventListener('click', () => void action(async () => {
        if (!await api.copyKey()) throw new Error('Start sharing before copying a pairing code.');
        return api.status();
    }, 'Pairing code copied. Transfer it privately and paste it into the companion.'));
    void api.status().then(state => show(state)).catch(() => {});
}
