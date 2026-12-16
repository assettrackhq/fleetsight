package mapping

import (
	"encoding/hex"
	"fmt"
	"math/bits"
	"strconv"

	"github.com/assettrackhq/teltonika"
)

// conversion is how one IO value becomes a parameter value.
type conversion uint8

const (
	asSent conversion = iota
	milli
	deci
	truth
	iccid
	ibutton
	signedDeci
	signedCenti
)

type ioRow struct {
	name string
	conv conversion
}

type Table struct {
	rows  map[uint16]ioRow
	gnss  uint16
	fixed func(v uint64) bool
}

func Default() Table {
	return Table{
		rows: ioTable,
		gnss: 69,
		// Traccar reads gnss.state 2 as no fix.
		fixed: func(v uint64) bool { return v != 2 },
	}
}

var ioTable = map[uint16]ioRow{
	239: {"engine.ignition.status", truth},
	240: {"movement.status", truth},
	66:  {"external.powersource.voltage", milli},
	67:  {"battery.voltage", milli},
	68:  {"battery.current", milli},
	113: {"battery.level", asSent},
	16:  {"vehicle.mileage", milli},
	199: {"segment.vehicle.mileage", milli},
	21:  {"gsm.signal.level", asSent},
	205: {"gsm.cellid", asSent},
	206: {"gsm.lac", asSent},
	241: {"gsm.operator.code", asSent},
	11:  {"gsm.sim.iccid", iccid},
	1:   {"din.1", truth},
	2:   {"din.2", truth},
	3:   {"din.3", truth},
	4:   {"din.4", truth},
	179: {"dout.1", truth},
	180: {"dout.2", truth},
	9:   {"ain.1", milli},
	10:  {"ain.2", milli},
	78:  {"ibutton.code", ibutton},
	69:  {"gnss.state.enum", asSent},
	181: {"position.pdop", deci},
	182: {"position.hdop", deci},
	200: {"sleep.mode.enum", asSent},
	72:  {"sensor.temperature.1", signedDeci},
	73:  {"sensor.temperature.2", signedDeci},
	74:  {"sensor.temperature.3", signedDeci},
	75:  {"sensor.temperature.4", signedDeci},
	25:  {"ble.sensor.temperature.1", signedCenti},
	26:  {"ble.sensor.temperature.2", signedCenti},
	27:  {"ble.sensor.temperature.3", signedCenti},
	28:  {"ble.sensor.temperature.4", signedCenti},
	250: {"trip.status", truth},
	251: {"idle.status", truth},
	89:  {"can.fuel.level", asSent},
	84:  {"can.fuel.volume", deci},
	83:  {"can.fuel.consumed", deci},
	85:  {"can.engine.rpm", asSent},
	87:  {"can.vehicle.mileage", milli},
	255: {"overspeeding.speed", asSent},
	254: {"absolute.acceleration", asSent},
}

func convert(c conversion, io teltonika.IO) (any, bool) {
	v := io.Value
	switch c {
	case milli:
		return float64(v) * 0.001, true
	case deci:
		return float64(v) * 0.1, true
	case truth:
		return v != 0, true
	case iccid:
		return strconv.FormatUint(v, 10), true
	case ibutton:
		if v == 0 {
			return nil, false
		}
		return fmt.Sprintf("%016X", bits.ReverseBytes64(v)), true
	case signedDeci:
		return float64(signExtend(v, io.Width)) * 0.1, true
	case signedCenti:
		return float64(signExtend(v, io.Width)) * 0.01, true
	default:
		return float64(v), true
	}
}

func signExtend(v uint64, width uint8) int64 {
	if width == 0 || width >= 8 {
		return int64(v)
	}
	shift := uint(64 - int(width)*8)
	return int64(v<<shift) >> shift
}

func hexValue(b []byte) string { return hex.EncodeToString(b) }
