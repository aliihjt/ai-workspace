#!/usr/bin/env python3
"""A virtual iPhone on a virtual radio, for tools/phone-test.py: gives this computer a Bluetooth adapter (/dev/vhci) and puts a phone in its
range, with Apple's notification and media services (Bluetooth LE) and a hands-free gateway with sound (classic Bluetooth). Made with Bumble
(the module `bumble`), as root. Reads one order a line, writes what it saw as JSON lines."""
import asyncio
import json
import logging
import struct
import sys
import time
from types import SimpleNamespace

from bumble import hci, hfp, link, lmp, rfcomm
from bumble.controller import Controller
from bumble.core import UUID, AdvertisingData, PhysicalTransport
from bumble.device import Device, DeviceConfiguration
from bumble.gatt import Characteristic, CharacteristicValue, Service
from bumble.host import Host
from bumble.pairing import PairingConfig, PairingDelegate
from bumble.transport import open_transport
from bumble.transport.common import AsyncPipeSink

logging.basicConfig(level=logging.WARNING, stream=sys.stderr)
ANCS = UUID("7905F431-B5CE-4E99-A40F-4B1E122D00D0")
PHONE, PC = "AA:BB:CC:00:11:22", "00:1A:7D:DA:71:13"
Keys = PairingDelegate.KeyDistribution


def tell(what, **more):
    print(json.dumps({"saw": what, **more}, ensure_ascii=False), flush=True)


class Air(link.LocalLink):
    """Bumble's pretend air, where the PC has a fixed address and the phone a passing one."""

    def send_acl_data(self, sender, destination, transport, data):
        if transport != PhysicalTransport.LE:
            return super().send_acl_data(sender, destination, transport, data)
        mine = sender.le_connections.get(destination)
        there = next((c for c in self.controllers if c is not sender and mine and mine.self_address in c.le_connections), None)
        if there:
            asyncio.get_running_loop().call_soon(there.on_link_acl_data, mine.self_address, transport, data)


# what a radio with both kinds of Bluetooth can do; Bumble's pretend one says it has only the new kind (LE), and Linux believes it
F = hci.LmpFeatureMask
BOTH = (F.ENCRYPTION | F.ROLE_SWITCH | F.SCO_LINK | F.HV3_PACKETS | F.CVSD_SYNCHRONOUS_DATA | F.EXTENDED_SCO_LINK_EV3_PACKETS | F.LE_SUPPORTED_CONTROLLER
        | F.SIMULTANEOUS_LE_AND_BR_EDR_TO_SAME_DEVICE_CAPABLE_CONTROLLER | F.EXTENDED_INQUIRY_RESPONSE | F.SECURE_SIMPLE_PAIRING_CONTROLLER_SUPPORT | F.EXTENDED_FEATURES)
# commands of the classic kind it does not know, with a good answer (what follows the status)
ANSWERS = {"READ_VOICE_SETTING": b"\x60\0", "READ_NUMBER_OF_SUPPORTED_IAC": b"\x01", "READ_CURRENT_IAC_LAP": b"\x01\x33\x8b\x9e", "SET_EVENT_FILTER": b"",
           "WRITE_CONNECTION_ACCEPT_TIMEOUT": b"", "WRITE_INQUIRY_MODE": b"", "WRITE_DEFAULT_LINK_POLICY_SETTINGS": b"", "WRITE_AUTHENTICATION_ENABLE": b"",
           "WRITE_PAGE_SCAN_ACTIVITY": b"", "WRITE_PAGE_SCAN_TYPE": b"", "WRITE_CURRENT_IAC_LAP": b"", "WRITE_VOICE_SETTING": b"",
           "WRITE_SECURE_CONNECTIONS_HOST_SUPPORT": b"", "READ_INQUIRY_RESPONSE_TRANSMIT_POWER_LEVEL": b"\0", "READ_PAGE_SCAN_ACTIVITY": b"\0\x08\x12\0",
           "READ_PAGE_SCAN_TYPE": b"\0", "READ_STORED_LINK_KEY": bytes(4), "DELETE_STORED_LINK_KEY": bytes(2)}


class Radio(Controller):
    """With the classic half and the sound of calls, which Bumble's pretend controller leaves out."""

    def __init__(self, *args, **more):
        super().__init__(*args, **more)
        self.lmp_features, self.acl_data_packet_length = BOTH, 1021
        # Linux leaves out the sound of calls when the radio does not say that it knows these
        self.supported_commands = self.supported_commands | {hci.HCI_READ_VOICE_SETTING_COMMAND, hci.HCI_WRITE_VOICE_SETTING_COMMAND,
                                                             hci.HCI_SETUP_SYNCHRONOUS_CONNECTION_COMMAND,
                                                             hci.HCI_ACCEPT_SYNCHRONOUS_CONNECTION_REQUEST_COMMAND,
                                                             hci.HCI_REJECT_SYNCHRONOUS_CONNECTION_REQUEST_COMMAND}

    def event(self, code, data):
        raw = bytes([4, code, len(data)]) + data
        if self.log:
            print(f"{time.time() % 1000:.2f} < own event {raw.hex()}", file=self.log, flush=True)
        if self.host:
            asyncio.get_running_loop().call_soon(self.host.on_packet, raw)

    def on_hci_command_packet(self, command):
        name, op = command.name.removeprefix("HCI_").removesuffix("_COMMAND"), struct.pack("<H", command.op_code)
        handle = command.parameters[:2] if command.parameters else b""
        if name in ANSWERS:
            self.event(0x0E, b"\x01" + op + b"\0" + ANSWERS[name])
        elif name in ("WRITE_LINK_POLICY_SETTINGS", "WRITE_LINK_SUPERVISION_TIMEOUT"):
            self.event(0x0E, b"\x01" + op + b"\0" + handle)
        elif name in ("READ_CLOCK_OFFSET", "CHANGE_CONNECTION_PACKET_TYPE", "READ_REMOTE_VERSION_INFORMATION"):
            self.event(0x0F, b"\0\x01" + op)
            code, more = {"READ_CLOCK_OFFSET": (0x1C, bytes(2)), "CHANGE_CONNECTION_PACKET_TYPE": (0x1D, command.parameters[2:4])}.get(name, (0x0C, b"\x09\xff\xff\0\0"))
            self.event(code, b"\0" + handle + more)
        elif name == "SET_CONNECTION_ENCRYPTION":
            self.event(0x0F, b"\0\x01" + op)
            mine = self.find_classic_connection_by_handle(struct.unpack("<H", handle)[0])
            self.event(0x08, b"\0" + handle + b"\x02")
            for other in self.link.controllers:
                theirs = other.classic_connections.get(self.public_address) if other is not self and mine else None
                if theirs:
                    other.event(0x08, b"\0" + struct.pack("<H", theirs.handle) + b"\x02")
        elif name == "AUTHENTICATION_REQUESTED" and (mine := self.find_classic_connection_by_handle(command.connection_handle)):
            self.event(0x0F, b"\0\x01" + op)      # first the key from before, only without one a new pairing
            mine.ssp_state.is_initiator = True
            self.event(0x17, bytes(mine.peer_address))
        elif name in ("REJECT_CONNECTION_REQUEST", "REJECT_SYNCHRONOUS_CONNECTION_REQUEST"):
            self.event(0x0F, b"\0\x01" + op)
            for other in self.link.controllers:
                asked = other.classic_pending_commands.get(self.public_address, {}).pop(lmp.Opcode.LMP_ESCO_LINK_REQ, None) if other is not self else None
                if asked and not asked.done():
                    asked.set_result(command.parameters[6])
        elif name == "SETUP_SYNCHRONOUS_CONNECTION":
            self.on_hci_enhanced_setup_synchronous_connection_command(SimpleNamespace(op_code=command.op_code, connection_handle=struct.unpack("<H", handle)[0]))
        elif name == "ACCEPT_SYNCHRONOUS_CONNECTION_REQUEST":
            who = hci.Address(command.parameters[:6], hci.Address.PUBLIC_DEVICE_ADDRESS)
            self.on_hci_enhanced_accept_synchronous_connection_request_command(SimpleNamespace(op_code=command.op_code, bd_addr=who))
        else:
            super().on_hci_command_packet(command)

    log = None  # the PC's radio, packet by packet, for when a test fails

    def on_packet(self, packet):
        self.note(">", hci.HCI_Packet.from_bytes(packet))
        super().on_packet(packet)

    def send_hci_packet(self, packet):
        self.note("<", packet)
        super().send_hci_packet(packet)

    def note(self, way, packet):
        if self.log and not isinstance(packet, hci.HCI_SynchronousDataPacket) and "ADVERTISING_REPORT" not in str(packet):
            print(f"{time.time() % 1000:.2f} {way} {packet}"[:900], file=self.log, flush=True)

    def on_hci_packet(self, packet):
        if isinstance(packet, hci.HCI_SynchronousDataPacket):
            mine = next((s for s in self.sco_links.values() if s.handle == packet.connection_handle), None)
            for other in self.link.controllers:
                theirs = other.sco_links.get(self.public_address) if other is not self and mine else None
                if theirs:
                    other.send_hci_packet(hci.HCI_SynchronousDataPacket(theirs.handle, hci.HCI_SynchronousDataPacket.Status.CORRECTLY_RECEIVED_DATA, len(packet.data), packet.data))
            return
        super().on_hci_packet(packet)

    def on_hci_read_buffer_size_command(self, command):
        got = super().on_hci_read_buffer_size_command(command)
        got.hc_synchronous_data_packet_length, got.hc_total_num_synchronous_data_packets = 60, 8
        return got


class Compare(PairingDelegate):
    def __init__(self):
        everything = Keys.DISTRIBUTE_ENCRYPTION_KEY | Keys.DISTRIBUTE_IDENTITY_KEY | Keys.DISTRIBUTE_LINK_KEY
        super().__init__(PairingDelegate.IoCapability.DISPLAY_OUTPUT_AND_YES_NO_INPUT, everything, everything)

    async def compare_numbers(self, number, digits):
        tell("code", code=f"{number:0{digits}d}")
        return True


class IPhone:
    def __init__(self):
        self.notes, self.music, self.connection, self.agent, self.sco = {}, {}, None, None, None
        self.out, self.number, self.heard = False, "", 0

    async def start(self):
        air = Air()
        pc = await open_transport(sys.argv[1] if len(sys.argv) > 1 else "vhci")
        self.pc = Radio("PC", host_source=pc.source, host_sink=pc.sink, link=air, public_address=f"{PC}/P")
        self.pc.log = open("/tmp/radio.log", "w", encoding="utf-8")
        mine = Radio("iPhone", link=air, public_address=f"{PHONE}/P")
        config = DeviceConfiguration(name="Test iPhone", address=hci.Address("F0:F1:F2:F3:F4:F5"), irk=bytes(range(16)), le_privacy_enabled=True, classic_enabled=True,
                                     class_of_device=0x7A020C, keystore=None)
        self.device = Device(config=config, host=Host(mine, AsyncPipeSink(mine)))
        self.device.pairing_config_factory = lambda _c: PairingConfig(sc=True, mitm=True, bonding=True, delegate=Compare(), identity_address_type=PairingConfig.AddressType.PUBLIC)
        secret = Characteristic.WRITE_REQUIRES_ENCRYPTION | Characteristic.READ_REQUIRES_ENCRYPTION
        P = Characteristic.Properties

        def one(uuid, properties, write=None, read=None):
            return Characteristic(uuid, properties, secret, CharacteristicValue(read=read, write=write) if write or read else b"")
        self.source = one("9FBF120D-6301-42D9-8C58-25E699A21DBD", P.NOTIFY)
        self.data = one("22EAC6E9-24D6-4BB5-BE44-B36ACE7C7BFB", P.NOTIFY)
        self.update = one("2F7CABCE-808D-411F-9A0C-BB92BA96C102", P.NOTIFY | P.WRITE, write=self.wanted)
        self.command = one("9B3C81D8-57B1-4A8A-B8DF-0E56F7CA51C2", P.NOTIFY | P.WRITE, write=lambda _c, v: tell("media", command=v[0]))
        self.device.add_services([
            Service(ANCS, [self.source, one("69D1D8F3-45E1-49A8-9821-9BBDFDAAD9D9", P.WRITE, write=self.asked), self.data]),
            Service("89D3502B-0F36-433A-8EF4-C502AD55F8DC", [self.command, self.update,
                    one("C6B2F38C-23AB-46D8-A6AB-A3A870BBD5D7", P.READ | P.WRITE, write=lambda _c, v: setattr(self, "whole", f"{v[0]},{v[1]}"), read=lambda _c: self.music[self.whole].encode())])])
        self.device.on("connection", self.came)
        self.device.on("sco_connection", self.sound)
        self.device.on("sco_connection_failure", lambda *_: tell("sound refused"))
        self.device.on("sco_request", self.sound_wanted)
        self.line = None
        self.config = hfp.AgConfiguration(
            supported_ag_features=[hfp.AgFeature.THREE_WAY_CALLING, hfp.AgFeature.ENHANCED_CALL_STATUS, hfp.AgFeature.REJECT_CALL],
            supported_ag_indicators=[hfp.AgIndicatorState.call(), hfp.AgIndicatorState.callsetup(), hfp.AgIndicatorState.callheld(), hfp.AgIndicatorState.service(),
                                     hfp.AgIndicatorState.signal(), hfp.AgIndicatorState.roam(), hfp.AgIndicatorState.battchg()],
            supported_hf_indicators=[], supported_ag_call_hold_operations=[], supported_audio_codecs=[hfp.AudioCodec.CVSD])
        server = rfcomm.Server(self.device)
        channel = server.listen(self.calls_come)
        self.device.sdp_service_records = {0x00010001: hfp.make_ag_sdp_records(0x00010001, channel, self.config)}
        await self.device.power_on()
        await self.device.set_connectable(True)
        await self.device.set_discoverable(True)
        tell("ready")

    def came(self, connection):
        tell("connection", transport=connection.transport.name)
        connection.on("disconnection", lambda reason: tell("gone", transport=connection.transport.name, reason=int(reason)))

    # ---- Bluetooth LE: as the phone does when the person taps the PC, or when it hears the PC again
    async def find(self, discoverable):
        found = asyncio.get_running_loop().create_future()

        def heard(ad):
            wants = [u for u in ad.data.get_all(AdvertisingData.LIST_OF_128_BIT_SERVICE_SOLICITATION_UUIDS) or []]
            flags = ad.data.get(AdvertisingData.FLAGS) or 0
            open_ = bool(int(flags) & 3)
            if "7905F431" in str(wants).upper() and open_ == discoverable and not found.done():
                found.set_result((ad.address, ad.data.get(AdvertisingData.COMPLETE_LOCAL_NAME)))
        self.device.on("advertisement", heard)
        await self.device.start_scanning(filter_duplicates=False)
        try:
            return await asyncio.wait_for(found, 25)
        finally:
            self.device.remove_listener("advertisement", heard)
            await self.device.stop_scanning()

    async def do_tap(self):
        address, name = await self.find(True)
        tell("pc", name=str(name))
        self.connection = await self.device.connect(address, timeout=20)
        await self.device.pair(self.connection)
        tell("paired", encrypted=bool(self.connection.encryption))

    async def do_back(self):
        address, _ = await self.find(False)
        self.connection = await self.device.connect(address, timeout=20)
        await self.device.encrypt(self.connection)
        tell("back", encrypted=bool(self.connection.encryption))

    async def do_away(self):
        for c in list(self.device.connections.values()):
            await c.disconnect()

    # ---- notifications
    def tell_note(self, uid, what=0, flags=None):
        n = self.notes[uid]
        return self.device.notify_subscribers(self.source, struct.pack("<BBBBI", what, n["flags"] if flags is None else flags, n["category"], 1, uid))

    async def do_note(self, **n):
        self.notes[n["uid"]] = {"flags": 16, "category": 4, "date": time.strftime("%Y%m%dT%H%M%S"), "no": "Clear", **n}
        await self.tell_note(n["uid"])

    async def do_unnote(self, uid):
        await self.tell_note(uid, 2)

    async def asked(self, connection, data):
        reply = b""
        if data[0] == 0:
            uid = struct.unpack("<I", data[1:5])[0]
            reply = data[:5]
            for number, key in ((0, "app"), (1, "title"), (2, "subtitle"), (3, "text"), (5, "date"), (6, "yes"), (7, "no")):
                text = str(self.notes[uid].get(key, "")).encode()
                reply += struct.pack("<BH", number, len(text)) + text
        elif data[0] == 1:
            name = self.notes[1]["name"].encode()
            reply = data[:data.index(b"\0", 1) + 1] + struct.pack("<BH", 0, len(name)) + name
        else:
            tell("action", uid=data[1], yes=data[5] == 0)
        size = connection.att_mtu - 3
        for i in range(0, len(reply), size):
            await self.device.notify_subscriber(connection, self.data, reply[i:i + size])

    # ---- media
    def piece(self, entity, attribute):
        text = self.music.get(f"{entity},{attribute}", "").encode()
        return self.device.notify_subscribers(self.update, bytes([entity, attribute, len(text) > 17]) + text[:17])

    async def wanted(self, _connection, data):
        for attribute in data[1:]:
            await self.piece(data[0], attribute)

    async def do_music(self, **music):
        self.music = {k.replace("_", ","): v for k, v in music.items()}
        for key in self.music:
            await self.piece(*map(int, key.split(",")))

    # ---- calls
    def calls_come(self, dlc):
        self.agent = hfp.AgProtocol(dlc, self.config)
        self.agent.on("slc_complete", lambda: tell("calls"))
        self.agent.on("answer", lambda: asyncio.ensure_future(self.do_answered()))
        self.agent.on("hang_up", lambda: asyncio.ensure_future(self.do_over()))
        self.agent.on("dial", self.dialed)
        self.line = dlc.multiplexer.l2cap_channel.connection

    def light(self, name, value):
        self.agent.update_ag_indicator(getattr(hfp.AgIndicator, name), value)

    def call(self, state):
        self.agent.calls = [hfp.CallInfo(1, hfp.CallInfoDirection.MOBILE_ORIGINATED_CALL if self.out else hfp.CallInfoDirection.MOBILE_TERMINATED_CALL, state, hfp.CallInfoMode.VOICE,
                                         hfp.CallInfoMultiParty.NOT_IN_CONFERENCE, self.number, 145)] if state is not None else []

    def dialed(self, number):
        tell("dial", number=number)
        self.out, self.number = True, number.rstrip(";")
        self.call(hfp.CallInfoStatus.DIALING)
        self.light("CALL_SETUP", 2)

    async def do_ring(self, number):
        self.out, self.number = False, number
        self.call(hfp.CallInfoStatus.INCOMING)
        self.light("CALL_SETUP", 1)
        self.agent.send_ring()
        self.agent.send_cli_notification(hfp.CallLineIdentification(number=number, type=145))

    async def do_answered(self):
        tell("answered")
        self.call(hfp.CallInfoStatus.ACTIVE)
        self.light("CALL", 1)
        self.light("CALL_SETUP", 0)
        await self.device.send_command(hci.HCI_Enhanced_Setup_Synchronous_Connection_Command(
            connection_handle=self.line.handle, **hfp.ESCO_PARAMETERS[hfp.DefaultCodecParameters.ESCO_CVSD_S3].asdict()))

    def sound_wanted(self, connection, _kind):
        tell("sound wanted")
        asyncio.ensure_future(self.device.send_command(hci.HCI_Enhanced_Accept_Synchronous_Connection_Request_Command(
            bd_addr=connection.peer_address, **hfp.ESCO_PARAMETERS[hfp.DefaultCodecParameters.ESCO_CVSD_S3].asdict())))

    def sound(self, sco):
        tell("sound")
        self.sco, self.heard = sco, 0

        def got(packet):
            self.heard += len(packet.data)
        sco.sink = got

        async def speak():
            while self.sco is sco:
                for _ in range(5):
                    self.device.host.send_sco_sdu(sco.handle, b"\x10\x20" * 24)
                await asyncio.sleep(0.015)
        asyncio.ensure_future(speak())
        sco.on("disconnection", lambda _r: self.silent(sco))

    def silent(self, sco):
        if self.sco is sco:
            self.sco = None
            tell("silence", heard=self.heard)

    async def do_over(self):
        tell("over")
        self.call(None)
        self.light("CALL", 0)
        self.light("CALL_SETUP", 0)
        if self.sco:
            await self.sco.disconnect()

    async def do_drop(self):
        """The calls line only."""
        if self.line:
            await self.line.disconnect()


async def main():
    phone = IPhone()
    await phone.start()
    orders = asyncio.StreamReader()
    await asyncio.get_running_loop().connect_read_pipe(lambda: asyncio.StreamReaderProtocol(orders), sys.stdin)
    while line := await orders.readline():
        word, _, rest = line.decode().strip().partition(" ")
        try:
            await getattr(phone, f"do_{word}")(**json.loads(rest or "{}"))
            tell("done", order=word)
        except Exception as e:  # noqa: BLE001 (a test tool: the test decides)
            tell("failed", order=word, error=f"{type(e).__name__}: {e}")


asyncio.run(main())
