# Trains the model that says how much water a normal sow drinks in each hour
# The data are the CSV files from the Export CSV button of the vet page
import glob

import joblib
import matplotlib.pyplot as plt
import pandas as pd
from sklearn.ensemble import RandomForestRegressor
from sklearn.metrics import mean_absolute_error, r2_score

INPUTS = ["farm_hour", "temp_avg_c", "hum_avg_pct"]

# Load all the files together and keep only the complete hours
files = sorted(glob.glob("data/*.csv"))
data = pd.concat([pd.read_csv(file) for file in files])
data = data[data["minutes_with_data"] == 60].dropna()

# Three healthy sows to train
# To test we use a healthy sow and a sick sow that the model has never seen
train = data[data["sow"].isin(["sow-01", "sow-02", "sow-04"])]
healthy = data[data["sow"] == "sow-05"]
sick = data[data["sow"] == "sow-03"]

model = RandomForestRegressor(n_estimators=100, min_samples_leaf=10, random_state=0)
model.fit(train[INPUTS].values, train["water_l"])

expected = model.predict(healthy[INPUTS].values)
print("Hours to train", len(train))
print("Mean error", round(mean_absolute_error(healthy["water_l"], expected), 3), "L per hour")
print("R2", round(r2_score(healthy["water_l"], expected), 3))


# Measured and expected litres of each complete day
def litres_per_day(sow):
    sow = sow.copy()
    sow["expected"] = model.predict(sow[INPUTS].values)
    days = sow.groupby("farm_day")
    totals = days[["water_l", "expected"]].sum()[days.size() == 24]
    totals["percent"] = 100 * (totals["water_l"] - totals["expected"]) / totals["expected"]
    return totals


# Plot to see if the model tells the sick sow from the healthy one
figure, plots = plt.subplots(1, 2, figsize=(11, 4), sharey=True)
for plot, sow, title in [(plots[0], healthy, "Healthy sow"), (plots[1], sick, "Sow that drinks less every day")]:
    totals = litres_per_day(sow)
    print(title, "last days", totals["percent"].round().astype(int).tolist()[-9:], "%")
    x = range(len(totals))
    plot.fill_between(x, totals["expected"] * 0.75, totals["expected"] * 1.25, color="#ecc9c3", label="Normal range")
    plot.plot(x, totals["water_l"], color="#2f5d50", linewidth=2, label="Water measured")
    bad = totals["percent"].abs() >= 25
    plot.scatter([i for i in x if bad.iloc[i]], totals["water_l"][bad], color="#d97706", marker="^", s=70, zorder=3, label="Anomaly")
    plot.set_title(title)
    plot.set_xlabel("Day")
    plot.set_ylim(0, 40)
    plot.spines[["top", "right"]].set_visible(False)
plots[0].set_ylabel("Litres per day")
plots[1].legend(loc="lower left", frameon=False)
figure.suptitle("Simulated sows that the model has never seen")
figure.tight_layout()
figure.savefig("result.png", dpi=150)

# Save the model and its description for the web
info = {
    "name": "Random forest, litres of water expected in each hour",
    "version": "1",
    "trainedWith": f"{len(train)} hours of 3 simulated healthy sows",
}
joblib.dump({"model": model, "info": info}, "../functions/model.joblib", compress=3)
