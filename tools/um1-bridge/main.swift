/**
 * Pont USB → MIDI pour l'interface Roland/Edirol UM-1 (0x0582:0x0009).
 *
 * macOS ne reconnaît pas cette interface sans le pilote Roland, qui ne se
 * charge plus depuis macOS 11. Ce programme ouvre l'interface en espace
 * utilisateur (aucune extension noyau), lit les paquets MIDI USB (4 octets)
 * sur l'endpoint bulk IN et les republie sur une entrée MIDI virtuelle
 * « UM-1 (Laurent) », visible par Chrome comme une entrée normale.
 *
 * Usage : um1-bridge            pont MIDI (tourne jusqu'à Ctrl+C)
 *         um1-bridge --dump N   affiche les paquets bruts pendant N secondes
 */
import CoreMIDI
import Foundation
import IOKit
import IOUSBHost

let vendorID = 0x0582
let productID = 0x0009
let midiInterfaceNumber = 2
let inEndpoint: UInt8 = 0x81
let sourceName = "UM-1 (Laurent)"

func log(_ message: String) {
  FileHandle.standardError.write((message + "\n").data(using: .utf8)!)
}

func matching(_ className: String, _ extra: [String: Int]) -> CFDictionary {
  let dict = IOServiceMatching(className) as NSMutableDictionary
  dict["idVendor"] = vendorID
  dict["idProduct"] = productID
  for (key, value) in extra { dict[key] = value }
  return dict as CFDictionary
}

/** Cherche l'interface USB de l'UM-1 portant ce numéro. */
func findInterface(number: Int) -> io_service_t {
  var iterator: io_iterator_t = 0
  guard IOServiceGetMatchingServices(kIOMainPortDefault, IOServiceMatching("IOUSBHostInterface"), &iterator) == KERN_SUCCESS else { return 0 }
  defer { IOObjectRelease(iterator) }
  while case let service = IOIteratorNext(iterator), service != 0 {
    func prop(_ key: String) -> Int? {
      IORegistryEntryCreateCFProperty(service, key as CFString, kCFAllocatorDefault, 0)?.takeRetainedValue() as? Int
    }
    if prop("idVendor") == vendorID && prop("idProduct") == productID && prop("bInterfaceNumber") == number {
      return service
    }
    IOObjectRelease(service)
  }
  return 0
}

/** Ouvre l'interface MIDI (n° 2) après avoir configuré l'appareil. */
func openMidiInterface() throws -> (IOUSBHostDevice, IOUSBHostInterface) {
  let deviceService = IOServiceGetMatchingService(kIOMainPortDefault, matching("IOUSBHostDevice", [:]))
  guard deviceService != 0 else { throw NSError(domain: "um1", code: 1, userInfo: [NSLocalizedDescriptionKey: "UM-1 introuvable (branchée ?)"]) }
  let device = try IOUSBHostDevice(__ioService: deviceService, options: [], queue: nil, interestHandler: nil)
  // Configuration 1 : macOS crée alors les objets « interface ».
  // Déjà configurée (lancement précédent) : on ne recrée pas les interfaces.
  let current = IORegistryEntryCreateCFProperty(deviceService, "kUSBCurrentConfiguration" as CFString, kCFAllocatorDefault, 0)?.takeRetainedValue() as? Int
  if current != 1 {
    try device.__configure(withValue: 1, matchInterfaces: true)
  }
  var interfaceService: io_service_t = 0
  for _ in 0..<100 {
    interfaceService = findInterface(number: midiInterfaceNumber)
    if interfaceService != 0 { break }
    Thread.sleep(forTimeInterval: 0.05)
  }
  guard interfaceService != 0 else { throw NSError(domain: "um1", code: 2, userInfo: [NSLocalizedDescriptionKey: "interface MIDI n° 2 introuvable"]) }
  let interface = try IOUSBHostInterface(__ioService: interfaceService, options: [], queue: nil, interestHandler: nil)
  return (device, interface)
}

/** Nombre d'octets MIDI utiles selon le code CIN d'un paquet MIDI USB. */
func midiLength(cin: UInt8) -> Int {
  switch cin {
  case 0x8, 0x9, 0xA, 0xB, 0xE, 0x3, 0x4, 0x7: return 3
  case 0xC, 0xD, 0x2, 0x6: return 2
  case 0xF, 0x5: return 1
  default: return 0
  }
}

let args = CommandLine.arguments
let dumpSeconds: Double? = {
  if let index = args.firstIndex(of: "--dump"), index + 1 < args.count { return Double(args[index + 1]) }
  return nil
}()

do {
  let (_, interface) = try openMidiInterface()
  let pipe = try interface.copyPipe(withAddress: Int(inEndpoint))
  log("UM-1 ouverte (interface \(midiInterfaceNumber), endpoint 0x81).")

  var client = MIDIClientRef()
  var source = MIDIEndpointRef()
  if dumpSeconds == nil {
    var status = MIDIClientCreate("Laurent UM-1" as CFString, nil, nil, &client)
    if status == noErr { status = MIDISourceCreate(client, sourceName as CFString, &source) }
    guard status == noErr else { log("Création de l'entrée MIDI virtuelle impossible (\(status))."); exit(1) }
    log("Entrée MIDI virtuelle « \(sourceName) » prête. Ctrl+C pour arrêter.")
  }

  let deadline = dumpSeconds.map { Date().addingTimeInterval($0) }
  let buffer = NSMutableData(length: 64)!
  var packetCount = 0
  while deadline == nil || Date() < deadline! {
    var transferred: UInt = 0
    do {
      try pipe.__sendIORequest(with: buffer, bytesTransferred: &transferred, completionTimeout: 1.0)
    } catch {
      let code = (error as NSError).code
      // Délai dépassé sans donnée : normal quand on ne joue pas.
      if code == Int(kIOReturnTimeout) || code == Int(Int32(bitPattern: 0xE0004051)) { continue }
      log("Lecture USB interrompue : \(error.localizedDescription)")
      exit(2)
    }
    let timestamp = mach_absolute_time()
    let bytes = buffer.bytes.assumingMemoryBound(to: UInt8.self)
    var offset = 0
    while offset + 4 <= Int(transferred) {
      let header = bytes[offset]
      let cin = header & 0x0F
      let length = midiLength(cin: cin)
      let data = [bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]]
      offset += 4
      if header == 0 || length == 0 { continue }
      // Active sensing (0xFE) envoyé en continu par le module : inutile.
      if data[0] == 0xFE { continue }
      packetCount += 1
      if dumpSeconds != nil {
        let hex = data.prefix(length).map { String(format: "%02X", $0) }.joined(separator: " ")
        print(String(format: "%02X", header), "→", hex)
        continue
      }
      var packetList = MIDIPacketList()
      let packet = MIDIPacketListInit(&packetList)
      _ = MIDIPacketListAdd(&packetList, MemoryLayout<MIDIPacketList>.size, packet, timestamp, length, data)
      MIDIReceived(source, &packetList)
    }
  }
  if dumpSeconds != nil { log("Capture terminée : \(packetCount) message(s) MIDI.") }
} catch {
  log("Erreur : \(error.localizedDescription)")
  exit(1)
}
