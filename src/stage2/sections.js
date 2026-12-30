'use strict';
// Numbers and names of the daily report sections as the report shows them. The checks keep the internal keys.
const SECTIONS = {
  '2.1': '1.0 Well information', '2.2': '2.0 Cased hole', '2.3': '3.0 Open hole', wp: '3.1 Well profile', '2.4': '4.0 Bit information', '2.5': '5.0 BHA',
  '2.6': '5.0 BHA', '2.7': '6.0 BHA visualization', '2.8': '9.0 Drilling parameters', '2.9': '8.0 Time distribution',
  '2.10': '10.0 Mud properties', '2.11': '11.0 Mud pumps', '2.12': '12.0 Solids control equipment', '2.13': '13.0 Daily transaction',
  '2.14': '13.0 Daily transaction', tk: '14.0 Tank schematic', '2.15': '15.0 Product concentration', '2.16': '16.0 Hydraulics', inv: 'Active inventory',
};
const sectionName = (k) => SECTIONS[k] || k;
module.exports = { SECTIONS, sectionName };
