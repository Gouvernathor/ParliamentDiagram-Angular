import { PercentPipe } from "@angular/common";
import { Component, computed, effect, inject, signal } from "@angular/core";
import { FormField, applyEach, disabled, form, max, min, minLength, validate } from "@angular/forms/signals";
import { MatButtonToggleModule } from "@angular/material/button-toggle";
import { MatCheckboxModule } from "@angular/material/checkbox";
import { MatExpansionModule } from "@angular/material/expansion";
import { MatInputModule } from "@angular/material/input";
import { MatRadioModule } from "@angular/material/radio";
import { MatSelectModule } from "@angular/material/select";
import { MatSliderModule } from "@angular/material/slider";
import { ColorInput } from "../shared/color-input";
import { Contents } from "../shared/contents.directive";
import { StandardPage } from "../shared/standard-page/standard-page";
import { validateIsInteger } from "../shared/validation";
import { CalculatorData, CalculatorService, type Party } from "./calculator.service";
import { Preset, presets } from "./presets";

@Component({
    imports: [
        StandardPage, Contents, ColorInput,
        FormField, PercentPipe,
        MatButtonToggleModule, MatCheckboxModule, MatExpansionModule, MatInputModule, MatRadioModule, MatSelectModule, MatSliderModule,
    ],
    templateUrl: "./calculator.html",
    styleUrl: "./calculator.scss",
})
export class CalculatorPage {
    private readonly service = inject(CalculatorService);

    protected readonly presets = presets;

    protected readonly currentPreset = signal<Preset|null>(null);
    protected readonly form = form(signal<CalculatorData>({
        parties: [],
        useMajorityRatio: true,
        majorityRatio: .5,
        majorityThreshold: null,
        countAbstainAsAgainst: false,
        displayAbstainIfNotCountedAsAgainst: true,
        editPartyList: true,
        borderThickness: .3,
    }), schemaPath => {
        minLength(schemaPath.parties, 1);
        applyEach(schemaPath.parties, party => {
            min(party.nSeats, 0);
            validate(party.nSeats, validateIsInteger);

            min(party.nYea, 0);
            max(party.nYea, ({valueOf}) => valueOf(party.nSeats), {
                message: "The number of votes for is higher than the number of seats",
            });
            validate(party.nYea, validateIsInteger);

            min(party.nNay, 0);
            max(party.nNay, ({valueOf}) => valueOf(party.nSeats), {
                message: "The number of votes against is higher than the number of seats",
            });
            validate(party.nNay, validateIsInteger);

            validate(party, ({ value }) => {
                const { name, nSeats, nYea, nNay } = value();
                if (nSeats < nYea+nNay) {
                    return {
                        kind: "number of seats",
                        message: `The number of expressed votes is higher than the number of seats for party ${name}`,
                    };
                }
                return;
            });
        });
        validate(schemaPath.parties, () => {
            const nSeatsToDisplay = this.nSeatsToDisplay();
            if (nSeatsToDisplay <= 0) {
                return {
                    kind: "minimum seats",
                    message: "There must be at least one seat",
                };
            }
            return;
        });

        disabled(schemaPath.majorityRatio, { when: ({valueOf}) => !valueOf(schemaPath.useMajorityRatio)});
        min(schemaPath.majorityRatio, 0);
        max(schemaPath.majorityRatio, 1);
        disabled(schemaPath.majorityThreshold, { when: ({valueOf}) => valueOf(schemaPath.useMajorityRatio)});
        min(schemaPath.majorityThreshold, 0);
        max(schemaPath.majorityThreshold, () => this.nSeatsToDisplay(), {
            message: "The threshold cannot be higher than the number of seats",
        });

        min(schemaPath.borderThickness, 0.0000000000000000000001);
        max(schemaPath.borderThickness, 1);
    });

    protected readonly totalNSeats = computed(() =>
        this.form.parties().value().reduce((a, p) => a + p.nSeats, 0));
    /**
     * Takes into account that abstain votes are sometimes not displayed
     */
    protected readonly nSeatsToDisplay = computed(() => {
        if (this.form.countAbstainAsAgainst().value() || this.form.displayAbstainIfNotCountedAsAgainst().value()) {
            return this.totalNSeats();
        }
        return this.form.parties().value().reduce((a, p) => a + p.nYea+p.nNay, 0);
    });

    protected readonly errorMessages = computed(() =>
        this.form().errorSummary().map(e => e.message).filter(m => m));

    protected readonly diagram = computed<Element|null>(() => this.service.getDiagram(this.form()));

    constructor() {
        effect(() => {
            if (this.form.editPartyList().value()) {
                this.currentPreset.set(null);
            }
        });

        effect(() => {
            if (!this.form.useMajorityRatio().value()) {
                const thresh = this.form.majorityThreshold().value();
                const nSeatsToDisplay = this.nSeatsToDisplay();
                if (thresh == null || thresh > nSeatsToDisplay) {
                    const half = Math.ceil(nSeatsToDisplay / 2);
                    this.form.majorityThreshold().value.set(half);
                }
            }
        });
    }

    protected usePreset(preset: Preset) {
        this.currentPreset.set(preset);
        this.form.parties().value.set(preset.parties.map(p => ({ ...p, nYea: 0, nNay: 0 })));
        this.form.editPartyList().value.set(false);
        this.form.useMajorityRatio().value.set(true);
        this.form.majorityThreshold().value.set(null);
    }

    protected isPartyFor(value: Party): boolean {
        return value.nSeats > 0 && (value.nSeats === value.nYea);
    }
    protected isPartyAbstain(value: Party): boolean {
        return value.nSeats > 0 && (value.nYea + value.nNay === 0);
    }
    protected isPartyAgainst(value: Party): boolean {
        return value.nSeats > 0 && (value.nSeats === value.nNay);
    }
}
