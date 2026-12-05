// Default data taken from the WIESPL "Quotation format for software" workbook.
import { PANELS, panelSpec } from '../public/js/panels.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { db, getSettings, setSettings, DATA_DIR } from './db.js';
import { hashPassword } from './auth.js';

export const DEFAULT_SETTINGS = {
  // Client website enquiry form (enquire.html)
  web_trust: ['14+ years designing and building modular OTs', 'Designed to NABH norms', 'Our own AHU, made at our Pune works', 'Room pressure can be switched between positive and negative'],
  web_next_steps: 'Our team will call you within 24 hours to understand your requirement. We will then share a sample layout and an estimate for your project.',
  web_brochure_url: '',
  web_whatsapp: '',
  web_show_estimate: 'No',
  // Automatic email to the client after the enquiry form (server/mail.js): off until set up
  web_mail_on: 'No',
  web_mail_host: '',
  web_mail_port: '587',
  web_mail_user: '',
  web_mail_from: '',
  web_mail_bcc: '',
  web_mail_subject: 'Thank you for your enquiry {{enquiry_no}} - WIESPL Modular OT',
  web_mail_body: "Dear {{name}},\n\nThank you for sharing your enquiry{{drawings}} for the proposed Modular Operation Theatre project. Your enquiry number is {{enquiry_no}}.\n\nWe appreciate your proactive approach toward developing a state-of-the-art OT complex. As you are aware, the Operation Theatre is one of the most critical areas of any hospital, where infection control, patient safety, surgical efficiency, and clinical outcomes play a vital role in building the hospital's reputation and credibility.\n\nAt WIESPL, we approach every project with great responsibility and commitment. Our objective goes beyond supplying a Modular OT. We focus on creating an environment that delivers the perfect balance of infection control, surgeon comfort, operational efficiency, and sustainability.\n\nWhile infection prevention remains the primary goal of any OT facility, we strongly believe in a surgeon-centric design philosophy. Surgeons and OT staff spend a significant portion of their professional lives inside the operating room. Therefore, temperature, humidity, airflow patterns, lighting quality, noise levels, and ergonomics significantly influence their comfort, concentration, and performance.\n\nOver the last 24 years, WIESPL has conducted extensive research and development in OT environmental control systems. We are proud to share that our research work on maintaining optimum OT temperature and humidity conditions has been published in the internationally recognized REHVA/ASHRAE HVAC journal. A copy of the publication is attached for your reference.\n\nOur advanced OT environmental management system not only provides a highly controlled infection-free environment but also significantly reduces operational costs. Using our AI-based PLC automation platform, hospitals can achieve substantial energy savings while maintaining compliance with stringent healthcare standards. Typical savings can be in the range of ₹4-5 lakh per OT per year, depending on usage patterns and local operating conditions.\n\nIn addition, healthcare is rapidly moving towards digital transformation. To support this evolution, WIESPL offers a comprehensive Digital OR Platform that enables surgical video integration, recording, live streaming, tele-mentoring, and centralized management of digital surgical workflows. A brief technical overview of the WIESPL Digital OR solution is also attached for your review.\n\nBased on your inputs, our engineering team will develop a customized solution optimized for infection control, surgeon comfort, energy efficiency, and long-term operational benefits.\n\nAt WIESPL, customer satisfaction and long-term project success remain our highest priorities. You can rely on our experience and expertise to deliver a solution that meets both present and future requirements of your hospital.\n\nWe look forward to submitting our detailed techno-commercial proposal.\n\nWarm Regards,\n\nSudhir [Surname]\nPrincipal\nWIESPL - Western India Electromedical Systems Pvt. Ltd.\nMobile: +91 XXXXX XXXXX\nEmail: XXXXX@wiespl.com\nwww.wiespl.com",
  web_estimates: [],
  company_name: 'WESTERN INDIA ELECTROMEDICAL SYSTEMS PVT. LTD.',
  company_short: 'WIESPL',
  tagline: 'Turnkey Solutions for Healthcare!',
  reg_address: 'Plot No.31, City S. No. 4415, Sr. No. 270, Dnyanaai, PCMC Link Road, Deoghar Society, Chinchwad, Pimpri Chinchwad, Pune, Maharashtra - 411033',
  works_address: 'Plot No.14, Narsimha Industrial Estate, Tathawade, Near Balaji Law College, Aundh-Rawet BRTS Road, Chinchwad, Pune - 411057. Maharashtra',
  phone: '+91-7276006580',
  email: 'clientsupport@wiespl.com',
  website: 'www.wiespl.com',
  cin: 'U33112PN2002PTC016644',
  gstin: '',
  state: 'Maharashtra',
  bank_details: '',
  quote_prefix: 'WIESPL',
  require_quote_approval: 'Yes',
  require_po_approval: 'Yes',
  letter_greeting: 'Dear Sir,',
  letter_intro: 'We acknowledge with thanks the receipt of your enquiry for MOT & Other Components.',
  letter_body: 'Enclosed please find our offer as per below Annexure along with our product literature for your kind reference.',
  letter_closing: 'Please feel free to ask for clarification required, if any.\nThanking you and assuring you of our best and prompt services at all times.',
  default_subject: 'WIESPL Techno-Commercial Offer for Modular OT, Passage & Other Component.',
  usp_title: 'Distinctive features of WIESPL HVAC Systems',
  usp: [
    'The Operation Theatre and ICU are some of the most infectious and critical work places in the entire hospital. Keeping these places sterile thus becomes a matter of paramount importance. At WIESPL, Our relentless passion over a period of 14 years in this field, making us one of the pioneers in Modular OT Manufactures in India, provide a solution with is tailor made as per your needs and abides all the Regulations and Norms Required( NABH etc).',
    'Our systems comes with unique features which make maintain sterility and air conditioning an easy task.',
    'Our system are designed to be minimalistic and user friendly which makes using our control panel an inviting experience .',
    'Our AHU( Air Handling Unit), which is the heart of any HVAC system, can be tweaked in various parameters to suit to your needs perfectly.',
    'Our AHU is manufactured by WIESPL , which is of the most renowned brand in this field. This goes without saying that all items, bought out or built in house, are of the highest quality and nor corners are cut to attain this.',
    'When we say we provide a modular system, we mean it as we provide in depth customisation to the user.',
    "The Air pressure inside the room can be modulated. The control range for this pressure has a wide spectrum which can go in the negative side as well. This means that at any given point the user can convert the room from a positive pressure room into a negative pressure room and vice versa. This mobility of room pressure helps in saving Area, money and time as an dedicated negative pressure room isn't required.",
    'The Air changes inside the room can be set as desired within the control range.',
    'The Air velocity coming from the Plenum can be modulated as desired within control range.',
    'These changes in velocity of air and the total air changes are provided for the user to experience maximum comfort while using the system.',
    'The System comes with Night mode and exhaust mode running functionality.',
    'In Night mode the Blower runs at the lowest rpm I.e. 20% speed. This reduces the energy consumption and keeps the Decibels generated by the AHU at its lowest value. All of this is achieved without compromising the sterility of the room.',
    'Fumigation is a important process carried out in a sterile area. The fumes generated by the reacting agents help kill the bacteria. However removing these fumes from the sterile area is also an important as. Our systems comes with a defumigation feature. When activated, the air inside the room is sucked out through the return duct and is then passed through a separate exhaust duct. This ensures the exhausted air to not mix with then supply air.',
    'Our Systems uses a *patented , we call SHRM which stands for Smart heat Recovery management. This negates the use of electrical heaters to control humidity and thus provides energy saving while maintaining precise control over humidity. This system helps achieve the desired humidity without adding any electrical load to the system. (This will be optional)',
    'Our system can convert in covid compatible system.',
    'All these features and more are done thanks to the Dedicated PLC system which is designed in house. The PLC acts a micro computer. It monitors and controls all the parameters of the system right from room temperature and RH to the coil temperature and compressor current consumption. The PLC makes sure all things right smoothly thus given the user a stress free experience.',
  ],
  terms: [
    'Price : Ex works (Pune) As mentioned in BOQ',
    'Payment : 50% advance with PO, 45% against PI before dispatch & 5% against installation completion.',
    'Material Delivery : 4-5 Weeks After Tech. Confirmed P.O., Advance, And drawing Approval whichever later.',
    'Taxes : GST,local levies (if any) will be Extra',
    'Warranty :  15 month from the date of delivery or12 months against Installation Completion (AHU & AC Warranty from the date of delivery).Our all units are warranted against any kind of manufacturing defects or Poor Workmanship for a period of 12 months from the date of dispatch. However, all Electrical or Electronic Components  etc. are not covered under above warranty if there is issue due to Voltage / frequency fluctuation / single phasing or any other electrical disorder at your end will not be covered under the above warranty Clause.',
    'Service : Free During Warrantee Period',
    'Transport : Extra @Actual',
    'Packaging : Including',
    'Transit Insurance : Including',
    'Validity : 30 Days Only',
    'Civil work, Scaffolding work, Electrical, Plumbing, Shade for AHU & AC : At Client’s End',
  ],
  client_scope: `1. CIVIL WORK
a. Cut-Outs for ducting : Openings in the wall as per the approved drawing
b. Cealing / Closure of the Openings : Closure / Sealing of the Cut-outs with brick work & Plaster etc. by your Civil contractor. Complete leak-proof work to be ensured at your end
c. Cut-Outs for Control Panels : Cut-outs in the wall inside the OT if required for surgeons control panel & on the outer wall of OT for fitment of De-fumigation panel etc. Sizes will be provided from our side.
d. Plumbing Piping Connections : Specific piping connections to be provided as per details for scrub
e. Riser Foundation : The risers need proper foundation which will be provided along with the ducting drawing. No pipe should run from the 4 corners of the OT (Electrical, Plumbing)
f. Plastering of the exposed / outdoor ducts if required : The outdoor ducting needs to be cemented so as to avoid loss of cooling due to atmospheric changes. This will also ensure efficient system operations during peak load conditions & lower running costs apart from longer duct life.
g. Duct, Window and Door installation : Exact drawings will be provided along with the ducting drawing, which will enable your civil contractor to make the required provision for grouting, correct wall openings etc. for fitment of the doors, Ducts, View Panels
h. AHU foundation blocks : WIESPL will provide the exact drawing / sizes for the said. The client is required to get the concrete blocks ready before the AHU installation.
2. FLOORING : Normal mosaic tiles or KOTA stone with rough polish are ideal for the laying of Vinyl flooring. Thus, the client needs to ensure that the tiles of the OT / Passage should not have a polished effect which affects the bonding of the Vinyl with the existing floor. The floor has to be prepared in terms of self-levelling.
3. AC INSTALLATION
a. Location of the AC Outdoor unit : The outdoor unit requires a well-ventilated space to ensure optimum operations & smooth functioning. Thus, suitable area should be made available from the client for the same. Fabrication stand will be provided by client for mounting ODU & copper piping tray.
b. Provision of Gas – Nitrogen, Oxygen & LPG for the above : The client will make provisions for providing the required gases for execution of the AC installation.
4. ELECTRICAL Cabling etc. : WIESPL will provide all the requisite drawings w.r.t. the AHU power supply, control panel, sliding door, Pass box, air shower etc. The specific sizes of the cables, required phase etc. will also be mentioned in the said drawings. The actual procurement & laying of the cables is in your scope. All electrical cables, isolators etc. will be provided by the customer as specified in the drawing. No joints will be accepted for cables required for control panels.
4.1 All internal sockets, switches etc. are in the client scope. WIESPL will only provide the required cut-outs in the modular panel, as per the details provided to us.
5. PLUMBING WORK : PVC Piping with U trap will be required till drainage line for water coming from AHU AC Coil
6. MGPS : MGPS is the scope of client. If the pendent is in the WIESPL scope, then WIESPL will provide gas points till false ceiling from pendent, from there to MGPS piping connection will be responsibility of MGPS vendor.
7. MATERIAL STORAGE : Client will provide a safe & clean area / room for the storage of all the material delivered at the site. The same will be kept in lock & key with one spare key always available with the client. Any theft, pilferage, damage to the stored material after the same has been acknowledged at the site by the client, will be the complete responsibility of the client. The minimum area required would be 350 to 400 sq. Ft.
8. MATERIAL LOADING & UNLOADING – Lifting & Shifting etc. : WIESPL will ensure the safe delivery of the material at the site. However, client will arrange the labour for unloading the material at site on their own cost.
9. WORKING AREA : WIESPL personnel will require a clean & obstacle free area to work.
a. Ventilation, Light & electrical connection : The said area shall be well ventilated & with provision for sufficient lighting. Also, a basic single phase electrical connection shall be made available to the working team.
b. Provision for Ladders / benches : WIESPL team shall be provided with required ladders / benches etc. as requested by them for the hanging of the ducts, plenum, cables etc.
10. GENERAL
a. Painting : WIESPL does not undertake the responsibility of any kind of wall painting etc. unless specifically mentioned so in the work order.
b. Scaffolding work : Proper safe scaffolding work for ducting will be the responsibility of the client
c. Payment terms : If there is delay in payments, the work schedule will also get affected. As work flow and payment flow should go hand in hand. So as per terms of payment decided at the time of finalization, client has to see that it should not get disturb. Stoppage in the work execution schedule may be implemented from WIESPL in case of delayed payments.
11. Lodging & Boarding : Client Scope`,
  scope_matrix: [
    ['Drawings', '1. Preparation of WIESPL scope drawings as per the approved work order.\n2. AHU location and ducting layout drawings.\n3. Flooring layout drawings.\n4. Modular panelling and accessories location drawings.', '1. Provision of latest architectural floor plans and sectional drawings, along with structural drawings indicating column and beam layouts.'],
    ['Civil & Infrastructure', '1. Identification of civil cut-outs, size revisions, or deviations with reference to the approved work order.', '1. Opening and closing of cut-outs as per approved drawings, including civil works for risers and AHU foundations.\n2. Rough polished Kota base flooring in areas where vinyl flooring is proposed.\n3. Door opening sizes as per work order, including grouting works for door frames.\n4. Provision of scaffolding required for ducting works.'],
    ['Electrical', '1. Electrical drawings indicating internal and external cabling layouts, internal electrical point locations, and total electrical load requirements for WIESPL systems.', '1. Execution of internal and external electrical cabling, sensor cabling, and installation of points with switches and sockets, strictly as per WIESPL drawings.'],
    ['Fabrication', '1. Preparation of fabrication drawings for ODU stands and external ducting supports.', '1. Fabrication and installation of ODU stands, external ducting supports, and shades for AHU and AHU control panels.'],
    ['MGPS Works', '1. Preparation of pendant drawings.', '1. MGPS drawings related to pendant/ Conduit works and MGPS point locations on internal OT/ICU/NICU panel walls.\n2. Provision of pendant MGPS flexible pipe connections to copper pipelines.'],
    ['AC Gases', '', '1. Supply of Nitrogen, Oxygen, and LPG required for AC installation works.'],
    ['Transport', '1. Packaging, loading, and transit insurance.', '1. Unloading of Material and Transportation charges.'],
    ['Working Infrastructure', '1. Regular cleaning allied to WIESPL works.', '1. Provision of safe Light, Electricity connections on the working floors.\n2. Availability of usable and potable water supply.\n3. Lockable store room of approximately 400–500 sq. ft.\n4. Accommodation (1 or 2 BHK with attached toilet) near the site for engineers, valid until site completion.\n5. Deep Cleaning just before flooring works.'],
  ],
  boq_note: 'Transportation charges will be extra in client scope.',
  invoice_terms: 'Interest @18% p.a. will be charged on payments delayed beyond the due date.\nSubject to Pune jurisdiction.',
  pan: 'AAACW3993K',
  // Purchase order defaults (from the WIESPL PO format, WIESPL/PUR./02/R0)
  po_doc_no: 'WIESPL/PUR./02/R0',
  // billing and shipping apart (5 Dec 2026): both start as the works address, as printed before
  po_billing_address: 'Western India Electromedical Systems Pvt. Ltd.\nPlot No.14, Narsimha Industrial Estate, Near Balaji Law College, Aundh-Rawet BRTS Road,\nTathawade, PUNE - 411 057. (Maharashtra)',
  po_delivery_address: 'Western India Electromedical Systems Pvt. Ltd.\nPlot No.14, Narsimha Industrial Estate, Near Balaji Law College, Aundh-Rawet BRTS Road,\nTathawade, PUNE - 411 057. (Maharashtra)',
  po_contact_person: 'Mrs. Vaishnavi',
  po_contact_phone: '8805008236',
  po_contact_emails: 'purchase@wiespl.com, ashwin.p@wiespl.com',
  po_greeting: 'Greetings from Western India !\nWe are pleased to confirm our order for the material as per the details given below :-',
  po_term_advance: 'Nil',
  po_term_balance: '100% Against P.I. Prior To Dispatch.',
  po_term_delivery: 'Dispatch Within 8 Days.',
  po_term_warranty: '-',
  po_term_freight: 'Extra',
  po_term_validity: 'One month from the PO date or till the period of delivery mentioned above, whichever is earlier',
  po_term_invoice: 'Please send 2 copies of invoice along with material.',
  po_term_jurisdiction: 'In case of dispute, the matter will be subject to Pimpri-Chinchwad (Pune) Jurisdiction',
  po_term_extra: 'Test Certificate Required Mandatory For Clearance Of Final Payment.',
  po_sign_names: { prepared: 'Mrs. Vaishnavi Shinde', technical: 'Mr. Ashwin Pimpale', commercial: '', approved: 'Mrs. Jai Hublikar' },
};

// [sort, code, name, kind, category, uom, qty_basis, default_qty, install_pct, description]
const P = [
  [10, 'ODU', 'Air Conditioner Outdoor Unit (ODU) - Carrier or equivalent', 'Heading', 'HVAC', 'Each', 'manual', 0, 0,
    `Air Conditioner Outdoor Unit (ODU)
Make: Carrier or equivalent
Air-cooled condensing unit using R410 refrigerant, complete with interconnecting refrigerant piping to the AHU, including pipe insulation, initial gas charging, nitrogen testing, and associated works.
Refrigerant Piping :
Scope includes supply and installation of copper (soft/hard) piping with all necessary fittings, pressure testing, insulation, tagging, and vacuuming. Pressure test certificates, jointly signed by contractor and client representatives, shall form part of the scope. Interconnecting refrigerant piping shall be provided with 9 mm thick Supreme make insulation, finished with black PVC tape.
Accessories Included with ODU System:
Suction line for ODU
Liquid line for ODU
Expansion valve, drier filter & side glass ,Pipe insulation
Cable Tray : GI cable tray of size 300 mm × 100 mm × 1.2 mm thickness, complete with cover and required hardware, for routing copper piping.
Note: Fabricated support/stand for mounting the cable tray shall be in the client’s scope`],
  [11, 'ODU-6TR', 'ODU Capacity - 6Tr DX (3Tr x 2No)', 'Item', 'HVAC', 'Each', 'manual', 1, 0, 'Capacity- 6Tr DX- 3Tr*2No'],
  [12, 'ODU-4TR', 'ODU Capacity - 4Tr DX (2Tr x 2No)', 'Item', 'HVAC', 'Each', 'manual', 0, 0, 'Capacity- 4Tr DX-2Tr*2No'],
  [20, 'AHU', 'Air Handling Unit (AHU) - WIESPL', 'Heading', 'HVAC', 'Each', 'manual', 0, 0,
    `Air Handling Unit (AHU)
Make: WIESPL
Panels: 45 mm thick double-skin construction with thermal break profile and PUF insulation (density: 40 kg/m³), complete with mixing box. Panels made-up of outside PPGI, 0.5 mm thickness, Inside plain GI 0.6mm thickness.
Coil Section: Hybrid System design with  6/8 row deep DX and 4/6 row CHW coils with hydrophilic coating.
Drain Pan : SS 304 construction with insulation
Fan : Plug fan (Kruger/Nicotra/Rosenberg make) with outlet velocity not exceeding 8 m/s for noise reduction
Motor : TEFC squirrel cage, IP55, VFD-compatible induction motor (Bharat Bijlee/Crompton/ABB make)
Heaters : SS 304 finned type heaters with PLC-based controller
Filters : 50 mm thick pre-filter,  305 mm thick fine filter, 75 mm thick plasma filter, 15-watt germicidal UV tubes with choke
Dampers : Manually operated aluminium dampers for supply, return, and fresh air.  Motorized aluminium damper with actuator for bypass air
Note :
1. Protective covering for the AHU shall be in the client’s scope.
2. CHW coil connections and manifold shall be under the client’s scope.`],
  [21, 'AHU-3000', 'AHU 3000 cfm (6TR DX + 4TR CHW)', 'Item', 'HVAC', 'Each', 'manual', 1, 0, 'AHU  3000 cfm (6TR DX + 4TR CHW)'],
  [22, 'AHU-2000', 'AHU 2000 cfm (4TR DX + 2TR CHW)', 'Item', 'HVAC', 'Each', 'manual', 0, 0, 'AHU  2000 cfm (4TR DX + 2TR CHW)'],
  [23, 'AHU-2500', 'AHU 2500 cfm (4TR DX + 3TR CHW)', 'Item', 'HVAC', 'No', 'manual', 0, 0, 'AHU  2500 cfm  (4TR DX + 3TR CHW)'],
  [30, 'DUCT', 'Aluminium Ducting', 'Item', 'HVAC', 'Sq. Ft', 'manual', 1500, 0,
    `Ducting
Ducting is designed to ensure low leakage, uniform airflow, and compliance with OT infection control standards.
MOC : Aluminium sheets (0.8 / 1.0 / 1.2 mm thickness as per duct size)
Construction : As per SMACNA with airtight flanged joints and sealant
Insulation : 13 mm thick closed-cell elastomeric insulation (Class O)
Supports : GI supports with proper spacing
Testing : Smoke test for leakage testing, air balancing, and LAF validation as per ISO 14644`],
  [40, 'RAR', 'Return Air Riser (SS 202 with UV)', 'Item', 'HVAC', 'Set', 'manual', 1, 0,
    `Return air riser
Return air risers made of SS 202,  with thermal insulation of suitable thickness. Each riser shall be complete with 11W germicidal UV lamp for air disinfection.
The system shall include SS 304 return air grilles with modular diffusion plate design for uniform air distribution, along with aluminium Volume Control Dampers (VCD) for precise air balancing.`],
  [50, 'LAF-10x10', 'LAF Plenum 10 ft x 10 ft (SS 304, H14 HEPA)', 'Item', 'LAF / Plenum', 'Each', 'manual', 1, 0,
    `LAF Plenum
Plenum Size : 10 ft x 10 ft
1. Plenum MOC: Stainless Steel 304
2. Thickness-  1.2 mm for 10 ft × 10 ft plenum
3. Plenum Diffuser Grill:
  - High-quality SS 304 diffuser grill designed to ensure unidirectional airflow in compliance with EN ISO 14644
4. Diffuser Grill Details:
   - SS 304 construction, 1.2 mm thick, engineered to provide uniform air velocity across the entire HEPA plenum for consistent air distribution over the OT table
5. Filter Housing & Pressure Chamber:
 -Made of SS 304 with matte finish, thickness 1.2 mm
6. Filter Section:
   - Mini-pleat HEPA filters (H14 grade)
   - Filters to be DOP tested for particle retention up to 0.3 micron
7. HEPA Filter Size & Quantity :
   -  Total filter area: 96 sq. ft. for 10 ft × 10 ft plenum
   - Make: AAF/ Spectrum/Thermodyne or equivalent .
8. Plenum Lighting:
   - LED light boxes on all four sides with LED tubes
   - Box dimensions: 200 mm × 2000 mm`],
  [51, 'LAF-6x8', 'LAF Plenum 6 ft x 8 ft (SS 304, H14 HEPA)', 'Item', 'LAF / Plenum', 'Each', 'manual', 0, 0,
    `LAF Plenum
Plenum Size : 6 ft x 8 ft
1. Plenum MOC: Stainless Steel 304
2. Thickness-  1.2 mm for 6 ft × 8 ft plenum
3. Plenum Diffuser Grill:
  - High-quality SS 304 diffuser grill designed to ensure unidirectional airflow in compliance with EN ISO 14644
4. Diffuser Grill Details:
   - SS 304 construction, 1.2 mm thick, engineered to provide uniform air velocity across the entire HEPA plenum for consistent air distribution over the OT table
5. Filter Housing & Pressure Chamber:
 -Made of SS 304 with matte finish, thickness 1.2 mm
6. Filter Section:
   - Mini-pleat HEPA filters (H14 grade)
   - Filters to be DOP tested for particle retention up to 0.3 micron
7. HEPA Filter Size & Quantity :
   -  Total filter area: 44 sq. ft. for 6 ft × 8 ft plenum
   - Make: AAF/ Spectrum/Thermodyne or equivalent .
8. Plenum Lighting:
   - LED light boxes on all four sides with LED tubes
   - Box dimensions: 200 mm × 2000 mm`],
  [60, 'AHU-CP', 'HVAC (AHU) Control Panel IP65', 'Item', 'Control Panels', 'Each', 'manual', 1, 0,
    `HVAC (AHU) control panel (IP 65)
HVAC system control panel comprising of following -
Enclosure:
IP65 rated, dust-tight and water jet protected CRCA powder-coated enclosure with bottom gland plate, neoprene door gasket, wall/floor mounting, and lockable door with interlock.
Power Supply & Ratings:
415V ±10%, 3 Phase, 50 Hz input; 230V AC . Suitable for continuous duty AHU applications.
Electrical Components:
MCCB/MCB incomer with interlock, VFD-based motor control, protections (OLR, short circuit, earth fault, phase failure/reversal), AC-3 contactors, MCBs, relays/timers, labelled terminals, and FRLS copper wiring.
Control & Automation:
Auto/Manual mode, VFD speed control, BMS/IBMS provision (Modbus/BACnet), fan failure interlocks.
Indications & Metering:
LED indications for Power, Run, Trip, selector switch, optional hour meter.
Sensors Integration:
Compatible with temperature, humidity, DP sensors (HEPA), airflow switch, and UV interlock with monitoring feedback.
Safety & Compliance:
As per IEC/IS standards with warning labels and internal schematic.
Cooling & Ventilation:
Fully sealed IP65 design with panel cooling fans.`],
  [70, 'ISMART', 'iSmart Device (Smart HVAC Monitoring & Control Module)', 'Item', 'Control Panels', 'Each', 'manual', 1, 0,
    `iSmart Device (Smart HVAC Monitoring & Control Module):
- Seamless integration with PLC-based HVAC systems for real-time data acquisition
- Continuous monitoring of key HVAC parameters including temperature, humidity, setpoints, system status (ON/OFF/modes), faults, alarms, and other critical data
- Inbuilt data logging with minimum 30-day storage capacity
- Facility to raise service requests/complaints directly through the system
- Wi-Fi enabled for cloud connectivity
- Secure data transmission to cloud/server for remote access
- Remote monitoring and control via mobile/web application
- Real-time fault detection with instant alerts and notifications
- Graphical trend analysis for temperature, humidity, and system performance
- Centralized dashboard for monitoring multiple HVAC/OT systems
- Remote adjustment of temperature and humidity setpoints
- System health monitoring with diagnostics for preventive maintenance
- Minimizes downtime through remote troubleshooting and quick response
- Role-based access control for enhanced security
- Scalable architecture to support multiple systems and locations
** Wi-Fi module Should be provided by client end.`],
  [80, 'TSCP-32', 'Touch Surgeon’s Control Panel (TSCP) 32"', 'Item', 'Control Panels', 'Each', 'manual', 1, 0,
    `Advanced PLC-based Touch Surgeon’s Control Panel (TSCP) : 32"
PLC/microprocessor-based Touch Surgeon’s Control Panel for Operation Theatre, designed for user-friendly operation, high reliability, and easy maintenance. The panel shall be equipped with a high-brightness capacitive touchscreen HMI with multi-language support and shall integrate all essential OT services. Communication with AHU/control panels shall be through a multiplexed communication system (Modbus RTU or equivalent).
1. HVAC Monitoring & Control
Real-time display of temperature and humidity, Setpoint adjustment through touchscreen, System ON/OFF control, PLC-based precise control logic with alarm indication
2. HEPA Filter Monitoring
HEPA filter health monitoring through differential pressure, Visual and audible alarm for filter choke condition
3. Lighting Control
ON/OFF control of ceiling lighting system with indication on touchscreen
4. Time Functions
Real-time digital clock display, Surgery elapsed timer (stopwatch) with start/stop/reset
5. Medical Gas Alarm System (MGPS)
Display and monitoring of all medical gases, High and low gas pressure alarm indication with mute facility.
6. Construction & Design
Flush-mounted, aesthetic OT-compatible design with Front fascia of toughened glass / antimicrobial surface, Seamless, easy-to-clean surface for infection control
7. Communication & Integration
Multiplexed communication with AHU panel, sensors, and controls, Protocols: Modbus RTU, BMS/IBMS integration provision`],
  [90, 'OOCP-10', 'Touchscreen Outside OT Control Panel 10"', 'Item', 'Control Panels', 'Each', 'manual', 1, 0,
    `Touchscreen Outside OT Control Panel 10"
SITC of PLC-based high-brightness touchscreen panel for Out -side OT control, providing AHU ON/OFF with status monitoring, differential pressure display with visual indication, temperature & humidity monitoring, defumigation system control with fire/safety interlock, night mode operation for energy saving, PLC Communication status, complete with Modbus connectivity for AHU/BMS integration, flush-mounted on outside wall of OT`],
  [100, 'VALID', 'System Validation', 'Item', 'Validation / Services', 'Each', 'manual', 1, 0,
    `System Validation
1. Particle count of air delivered through HEPA filters shall comply with Class 100 as per Federal Standard 209D, or ISO Class 5 as per ISO 14644-1
2. Air velocity at the operating area shall be minimum 0.45 m/s, in accordance with ASHRAE hospital HVAC recommendations
3. Room pressure 2.5 pascal to 5 pascal`],
  [110, 'WALL-PPGL', 'Modular Wall PPGL PUF Panels 100 mm', 'Item', 'Modular Panels', 'Sq. Ft', 'walls', 0, 0,
    `Modular Wall PPGL PUF Panels
100 mm thick PUF panels with 0.8 mm thick PPGL sheets on both sides (Jindal make), filled with fire-retardant PUF insulation of density 45 kg/m³, including provision for conduits to accommodate electrical cabling.`],
  [120, 'CEIL-PPGL', 'Modular Ceiling PPGL PUF Panels 50 mm', 'Item', 'Modular Panels', 'Sq. Ft', 'ceiling', 0, 0,
    `Modular Ceiling- PPGL PUF panels -
50 mm thick PUF panels with 0.8 mm thick PPGL sheets on both sides (Jindal make), filled with fire-retardant PUF insulation of density 45 kg/m³.`],
  [130, 'COVING', 'Coving (Aluminium / SS / PPGL)', 'Item', 'Modular Panels', 'R. Ft', 'coving', 0, 0,
    `Coving
Aluminum/SS/ PPGL Coving to be provided at floor-to-wall, wall-to-wall, and ceiling-to-wall junctions.`],
  [140, 'DOOR', 'Hermetically Sealed Automatic Sliding Door', 'Heading', 'Doors', 'Each', 'manual', 0, 0,
    `Hermetically  Sealed Automatic sliding Doors :
MOC: SS 304 sheet of 0.8mm thick.
Scope : Supply, and installation of hermetically sealed sliding doors, designed to be flush-mounted on both sides of the wall
Door Operation :
Fully automatic operation with smooth, effortless sliding on nylon wheels within an aluminium extrusion track
Track : Anodized aluminium profile (90 × 110 mm)
Door Blade : 60 mm thick with SS 304 finish on both sides
Insulation : 48 mm PUF insulation with density of 40 kg/m³
Handle : Stainless steel push-pull or lever type handle included
Controls & Safety Features : Microprocessor-based electronic control system to regulate door movement, direction, acceleration, and speed, driven by a low-noise pulse generator motor. The system includes photocell sensors for safety and obstruction detection.`],
  [141, 'DOOR-1800', 'Hermetic Door 1800 x 2100 mm', 'Item', 'Doors', 'Each', 'manual', 1, 0, 'Door Size : 1800mm*2100mm'],
  [142, 'DOOR-1200', 'Hermetic Door 1200 x 2100 mm', 'Item', 'Doors', 'Each', 'manual', 1, 0, 'Door Size : 1200mm*2100mm'],
  [150, 'XRAY', 'LED Twin Plate X-ray Viewer', 'Item', 'Accessories', 'Each', 'manual', 1, 0,
    `LED Twin Plate X-ray Viewer
Supply of a two-plate LED-type X-ray viewing screen with high-frequency illumination, designed to provide flicker-free luminance for clear film viewing. Each panel shall accommodate films up to 14” × 17” size. Brightness control shall be achieved through a dimming ballast with PCB mounted within the unit. The screen shall be flush-mounted with the operation theatre wall to minimize dust accumulation, prevent microbial growth, and facilitate easy cleaning.`],
  [160, 'VINYL', 'Antistatic Conductive Vinyl Flooring 3 mm', 'Item', 'Flooring', 'Sq. Ft', 'flooring', 0, 0,
    `Antistatic Conductive Vinyl flooring
3 mm thick antistatic conductive vinyl flooring (Armstrong or equivalent), installed over a copper grid system, in compliance with EN 649 standards. Electrical resistance shall conform to EN 1081`],
  [170, 'SLC', 'Self-Levelling Compound for Vinyl Flooring', 'Item', 'Flooring', 'Sq. Ft', 'flooring', 0, 0,
    `Self-Levelling Compound for Vinyl Flooring
Polymer-modified cementitious self-levelling compound applied over a clean, primed surface to achieve a smooth, level finish (2–3 mm thickness). Surface shall be crack-free, uniform, and suitable for vinyl flooring, with drying time of 24–48 hours before installation.`],
  [180, 'LED-2x2', 'LED Light 2 ft x 2 ft (36 W, IP54)', 'Item', 'Lighting', 'No', 'manual', 8, 0,
    `LED Light (2 ft × 2 ft)
- Type: LED Panel Light (Recessed / Surface / Suspended), non-hygroscopic, LED-based, and conform to IP54 protection rating
Size: 2ft × 2ft (600 × 600 mm)
- Wattage: 36 Watts
- Shape: Square, Input Voltage: 220–240V AC, 50/60 Hz
- Lighting Performance, Luminous Flux: 3600 – 4320 lumens
- Efficacy: ≥ 100–120 lm/W, Life Span: ≥ 50,000 hours
- Uniform & glare-free illumination, Flicker-free operation
- Energy saving up to 50–60% vs conventional lights
- Eco-friendly (No mercury, no UV/IR)`],
  [190, 'GLASS-PIC', 'Toughened Glass Picture Panels 4 x 7 ft', 'Item', 'Modular Panels', 'Each', 'manual', 1, 0,
    `Toughened Glass Picture Panels
- Panel Construction: 50 mm thick panel incorporating 8 mm toughened safety glass
- Panel Size & Quantity: 4 ft × 7 ft, 2 Nos. per OT
- Glass Type: Clear/low-iron toughened glass with high impact resistance, conforming to relevant safety standards
- Edge Finish: Machine-polished edges with chamfering for safety and aesthetics
- Mounting: Flush-mounted with modular wall system using concealed framework and airtight sealing
- Surface Finish: Smooth, non-porous, and easy-to-clean surface with no visible undulations
- Printing: Factory-printed, UV-resistant and non-fading, with no surface distortion
- Antibacterial Properties: Non-porous glass surface supports infection control and prevents microbial growth
- Sealing: Perimeter sealed with medical-grade silicone to ensure airtight and hygienic joints
- Maintenance: Scratch-resistant, stain-resistant, and compatible with hospital-grade disinfectants
- Aesthetics: Enhances OT ambience with high-quality visual finish and customizable graphics
- Designed to meet hygiene, durability, and aesthetic requirements of modular operation theatres`],
  [200, 'FIRE-DMP', 'Fire Safety Mechanism (Fire Damper)', 'Item', 'HVAC', 'Each', 'manual', 1, 0,
    `Fire Safety Mechanism
Fire damper with fusible link shall be installed in the return air duct to prevent the spread of fire and smoke. The damper shall automatically close upon reaching the specified temperature, ensuring effective fire containment. It shall be constructed from fire-rated materials and comply with relevant fire safety standards, with provision for inspection and maintenance.`],
  [210, 'BOARD', 'Magnetic Writing Board with Duster', 'Item', 'Accessories', 'Each', 'manual', 1, 0,
    `Magnetic Writing Board with Duster
Magnetic writing board in pure white color, size 600 mm × 800 mm. The board shall be made of magnetic laminated surface of 3M make bonded to a hard backing, with a surface thickness of 0.8 mm. Supplied complete with magnetic duster.`],
  [220, 'PEND-ANA', 'Single Arm Anaesthesia Pendant (CE/USFDA)', 'Item', 'Pendants', 'Each', 'manual', 1, 0,
    `Ceiling mounted Single Arm Anaesthesia Pendant (CE/USFDA Certified)
MOC : High-strength Aluminum construction with powder-coated finish; dustproof and anti-fouling design
Body Design : Rectangular, powder-coated structure with load Capacity: 50–150 kg having boom Length: 500–1000 mm. Rotation Up to 340° swivel rotation at pivot points, Integrated cavity within the main column for safe and organized pipeline management
Gas Outlet Configuration:
2 × Oxygen
1 × Nitrous Oxide
2 × Vacuum
2 × Air (4 bar)
1 × Air (7 bar)
1 × AGSS
Electrical & Data:
Power Outlets: 10 Nos. of 5/15 A electrical sockets
Integrated power outlets and data ports 1 each - HDMI, USB, RJ45, LAN
Mounting Provision : Suitable for 1 IV pole and syringe infusion pump
Trays: 2 Nos., each of size 400 × 500 mm, Drawer : 1 no - 400*500*140mm, Basket provision: 1no - Size 300 x 200 x 100mm
Functionality:
- Enables convenient positioning of medical gas outlets, electrical points, and equipment within the OT.
- Streamlined  design structure,  for laminar-flow-optimized use.
- Flexible design for the tray where in the height of the tray can be adjusted.`],
  [230, 'PEND-SUR', 'Double Arm Surgeon Pendant (CE/USFDA)', 'Item', 'Pendants', 'Each', 'manual', 1, 0,
    `Ceiling mounted Double  Arm Surgeon Pendant (CE/USFDA Certified)
MOC : High-strength Aluminum construction with powder-coated finish; dustproof and anti-fouling design
Body Design : Rectangular, powder-coated structure with load Capacity: 50–150 kg having boom Length: 500–1000 mm. Rotation Up to 340° swivel rotation at pivot points, Integrated cavity within the main column for safe and organized pipeline management
Gas Outlet Configuration:
2 × Oxygen
1 × Nitrous Oxide
2 × Vacuum
2 × Air (4 bar)
1 × Air (7 bar)
Electrical & Data:
Power Outlets: 10 Nos. of 5/15 A electrical sockets
Integrated power outlets and data ports 1 each - HDMI, USB, RJ45, LAN
Mounting Provision : Suitable for 1 IV pole and syringe infusion pump
Trays: 2 Nos., each of size 400 × 500 mm, Drawer : 1 no - 400*500*140mm, Basket provision: 1no - Size 300 x 200 x 100mm
Functionality:
- Enables convenient positioning of medical gas outlets, electrical points, and equipment within the OT.
- Streamlined  design structure,  for laminar-flow-optimized use.
- Flexible design for the tray where in the height of the tray can be adjusted.`],
  [240, 'SHRM', 'WIESPL Patented SHRM System (Smart Heat Recovery)', 'Item', 'HVAC', 'Each', 'manual', 1, 0,
    `WIESPL’s Patented SHRM System (Smart Heat Recovery Management):
WIESPL’s patented SHRM (Smart Heat Recovery Management) system is an advanced energy-efficient solution designed for precise humidity control in operation theatre HVAC systems. The system utilizes intelligent heat recovery principles to regulate humidity levels, thereby eliminating the need for conventional electrical reheaters.
Key Features & Advantages:
Energy Efficient: Eliminates electrical heaters, significantly reducing power consumption and operating costs
No Extra Electrical Load: Achieves required humidity levels without adding load to the electrical system
Precision Control: Maintains accurate and stable humidity levels suitable for OT environments
Heat Recovery Based: Reuses available thermal energy within the system for optimized performance
Improved System Reliability: Reduces dependency on heating elements, lowering maintenance requirements
Enhanced Sustainability: Contributes to green building practices and energy conservation
Seamless Integration: Compatible with AHU and PLC-based HVAC control systems
Consistent Indoor Conditions: Ensures stable temperature-humidity balance for critical healthcare applications
This system ensures optimal environmental control in operation theatres while maximizing energy savings and operational efficiency`],
  [250, 'STORAGE', 'SS 304 Storage Cabinet (wall integrated)', 'Item', 'Furniture / Storage', 'Each', 'manual', 2, 0,
    `Storage :
SS 304 storage cabinet integrated with modular OT wall panel system, suitable for sterile storage of surgical instruments, consumables, and accessories. Cabinet shall be perfectly aligned and flushed with wall panels
Height: 1800mm, Width: 1200mm, Depth: 300mm - exact size as per drawing / site condition
Cabinet body: SS 304 (AISI 304) stainless steel
Sheet thickness: 0.8 mm to 1.2 mm (minimum as per design)
Internal shelves: SS 304, Finish: Matt
Cabinet divided into multiple compartments
Door type: Hinged type, SS 304 doors with PUF infilled. SS frame with 5–6 mm glass for viewing panel, Opening angle: 90°
Hardware: Heavy-duty SS hinges, handles, tower bolt, Key lock, Load-bearing capacity suitable for surgical instruments
Minimum 3–5 shelves per unit`],
  [260, 'CONDUIT', 'PVC Conduit FRLS', 'Item', 'Accessories', 'Rmt', 'manual', 75, 0,
    `Conduit
PVC Conduit: ISI marked, FRLS (Fire Retardant Low Smoke)
Conduit Pipe for Electrical wiring & MGPS copper pipe.
**Client should submit point wiring layout & MGPS layout
Qty :As per actual site  measurement`],
  [null, 'PASSBOX', 'Pass Box (SS 304, mechanical interlock)', 'Item', 'Optional', 'Each', 'manual', 1, 12,
    `Pass box
• Mechanical interlocking which is maintenance-free, fail safe and maintains  clean room integrity by preventing both doors from being opened at the same time.
• The main body of the pass box is constructed of MEDICAL - grade stainless steel ( S. S. 304 ).
• The pass box base surface is constructed of stainless steel, making the work zone easy to clean.
• The door of pass box is double skin with the 300*300mm glass at the centre.
• Medical grade U.V. tube for sterilization of inside material.
• Internal size of pass box is 497 mm W x 497 mm H  x 497 mm L`],
];

export function seed() {
  // Settings: add any defaults that are missing, never overwrite edits.
  const current = getSettings();
  const missing = Object.fromEntries(Object.entries(DEFAULT_SETTINGS).filter(([k]) => !(k in current)));
  if (Object.keys(missing).length) setSettings(missing);
  // Company GSTIN as printed on WIESPL purchase orders, if not entered yet.
  if (!getSettings().gstin) setSettings({ gstin: '27AAACW3993K1ZR' });

  if (!db.prepare('SELECT COUNT(*) c FROM products').get().c) {
    const st = db.prepare(`INSERT INTO products (sort, code, name, kind, category, uom, qty_basis, default_qty, install_pct, description, rate, hsn, gst_rate, active, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, '', 18, 'Yes', 'system')`);
    for (const p of P) st.run(...p);
  }

  // WIESPL control panel range (V1–V5): added once by product code, never overwriting an edited product
  const hasCode = db.prepare('SELECT 1 FROM products WHERE code = ?');
  const addPanel = db.prepare(`INSERT INTO products (sort, code, name, kind, category, uom, qty_basis, default_qty, install_pct, description, rate, hsn, gst_rate, active, created_by)
    VALUES (?, ?, ?, 'Item', 'Control Panels', 'Each', 'manual', 1, 0, ?, 0, '', 18, 'Yes', 'system')`);
  PANELS.forEach((p, i) => { if (!hasCode.get(p.code)) addPanel.run(91 + i, p.code, `WIESPL ${p.name} (V${i + 1})`, panelSpec(p)); });

  if (!db.prepare('SELECT COUNT(*) c FROM users').get().c) {
    // On hosts without file access (e.g. Render) set ADMIN_PASSWORD in the environment instead.
    if (process.env.ADMIN_PASSWORD) {
      db.prepare('INSERT INTO users (username, name, role, pass_hash, must_change) VALUES (?, ?, ?, ?, 0)')
        .run('admin', 'Administrator', 'admin', hashPassword(process.env.ADMIN_PASSWORD));
      console.log('\n  First run: admin login created with the ADMIN_PASSWORD environment variable.\n');
      return;
    }
    const pw = crypto.randomBytes(6).toString('base64url');
    db.prepare('INSERT INTO users (username, name, role, pass_hash, must_change) VALUES (?, ?, ?, ?, 1)')
      .run('admin', 'Administrator', 'admin', hashPassword(pw));
    const file = path.join(DATA_DIR, 'initial-admin-password.txt');
    fs.writeFileSync(file, `WIESPL CRM first login\nusername: admin\npassword: ${pw}\n\nYou will be asked to change it after logging in. Delete this file afterwards.\n`);
    console.log(`\n  First run: admin login created. Credentials saved in ${file}\n`);
  }
}
